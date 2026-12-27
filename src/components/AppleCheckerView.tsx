import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ChevronLeft, Download, Heart, MoreHorizontal, Search } from 'lucide-react';
import {
  AppleBentoCategoryCard,
  AppleCategoryPills,
  AppleDetailSheet,
  AppleItemCard,
  AppleSegmentedControl,
  rarityDotHex,
  type DetailRow,
} from './AppleUiPrimitives';

export type CheckerGroupScope = 'all' | 'locker' | 'stw';
type OwnershipFilter = 'all' | 'owned' | 'slotted' | 'favorites' | 'archived' | 'missing' | 'exclusives';
type SyncScope = 'both' | 'offline' | 'online';

export interface CheckerItemRecord {
  id: string;
  template_id: string;
  normalized_asset_id: string;
  name: string;
  category: string;
  group: 'locker' | 'stw';
  profile_source: string;
  ownership_state: 'OWNED' | 'SLOTTED' | 'OWNED_AND_SLOTTED' | 'MISSING';
  rarity: string;
  series: string | null;
  season_introduced: string;
  icon_url: string | null;
  is_exclusive_or_og: boolean;
  exclusive_reason: string | null;
  power_level: number | null;
  supercharger_level: number;
  hero_class: string | null;
  commander_perk: string | null;
  standard_perk: string | null;
  perks: string[];
  quantity: number;
  is_favorite?: boolean;
  is_archived?: boolean;
}

export interface CategorySummaryRow {
  key: string;
  group: 'locker' | 'stw';
  label: string;
  shortLabel: string;
  icon: string;
  owned: number;
  slotted: number;
  total: number;
  percent: number;
  thumbnails: Array<{ id: string; name: string; icon_url: string | null; rarity: string }>;
}

interface CheckerApiResponse {
  ok?: boolean;
  account_id: string;
  display_name: string;
  account_level: number;
  vbucks: number;
  founder_status: string;
  stw_stats: {
    power_level: number;
    commander_level: number;
    collection_book_level: number;
    ventures_level: number;
    founder_status: string;
    mythic_leads: number;
    trap_durability_pct: number;
  };
  totals: {
    locker_owned: number;
    locker_total: number;
    stw_owned: number;
    stw_total: number;
    overall_owned: number;
    overall_total: number;
    exclusives_owned: number;
    overall_percent: number;
  };
  summary: CategorySummaryRow[];
  pagination: {
    page: number;
    page_size: number;
    total_items: number;
    total_pages: number;
  };
  items: CheckerItemRecord[];
}

function formatOwnership(state: CheckerItemRecord['ownership_state']): string {
  switch (state) {
    case 'OWNED_AND_SLOTTED':
      return 'Owned & Slotted';
    case 'OWNED':
      return 'Owned';
    case 'SLOTTED':
      return 'Slotted';
    default:
      return 'Missing';
  }
}

function formatShortSeason(raw: string): string {
  if (!raw) return 'Classic';
  return raw
    .replace(/^Introduced in\s+/i, '')
    .replace(/Chapter\s+(\d+),\s*Season\s+(\w+)/i, 'Ch$1 S$2')
    .replace(/^Season\s+(\d+)$/i, 'S$1')
    .replace(/Early Access \(2017\)/i, '2017');
}

export function AppleCheckerView({
  accountId = 'ProjectR_Offline_Account',
  scope = 'all',
  initialCategory = 'all_types',
  hideHeaderStats = false,
  refreshKey,
  onOpenSearchRef,
}: {
  accountId?: string;
  scope?: CheckerGroupScope;
  initialCategory?: string;
  hideHeaderStats?: boolean;
  refreshKey?: string | number;
  onOpenSearchRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory);
  const [ownership, setOwnership] = useState<OwnershipFilter>('all');
  const [syncScope, setSyncScope] = useState<SyncScope>('both');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CheckerApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedItem, setSelectedItem] = useState<CheckerItemRecord | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSelectedCategory(initialCategory);
    setPage(1);
  }, [initialCategory, scope]);

  useEffect(() => {
    if (onOpenSearchRef) {
      onOpenSearchRef.current = () => {
        if (selectedCategory === 'all_types') {
          setSelectedCategory(scope === 'stw' ? 'stw' : scope === 'locker' ? 'locker' : 'all');
        }
        window.setTimeout(() => searchInputRef.current?.focus(), 60);
      };
    }
  }, [onOpenSearchRef, scope, selectedCategory]);

  const queryCategory = useMemo(() => {
    if (selectedCategory === 'all_types') return scope === 'all' ? 'summary' : scope;
    return selectedCategory;
  }, [scope, selectedCategory]);

  const loadData = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        category: queryCategory,
        ownership,
        page: String(page),
        page_size: '60',
      });
      if (search.trim()) qs.set('search', search.trim());
      const res = await fetch(`/api/checker/${encodeURIComponent(accountId)}?${qs.toString()}`, {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const json = (await res.json()) as CheckerApiResponse;
      if (seq === requestSeqRef.current) {
        setData(json);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [accountId, ownership, page, queryCategory, search, refreshKey]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 80);
    return () => {
      window.clearTimeout(t);
      abortRef.current?.abort();
    };
  }, [loadData]);

  const handleToggleFavorite = useCallback(
    async (item: CheckerItemRecord) => {
      const nextFav = !item.is_favorite;
      setSelectedItem((prev) => (prev && prev.template_id === item.template_id ? { ...prev, is_favorite: nextFav } : prev));
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.template_id === item.template_id ? { ...it, is_favorite: nextFav } : it,
              ),
            }
          : prev,
      );
      try {
        const res = await fetch('/api/vault/cosmetic/favorite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ templateId: item.template_id, favorite: nextFav, scope: syncScope }),
        });
        if (res.ok) {
          void loadData();
        }
      } catch {
        void loadData();
      }
    },
    [loadData, syncScope],
  );

  const handleToggleArchive = useCallback(
    async (item: CheckerItemRecord) => {
      const nextArch = !item.is_archived;
      setSelectedItem((prev) => (prev && prev.template_id === item.template_id ? { ...prev, is_archived: nextArch } : prev));
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.template_id === item.template_id ? { ...it, is_archived: nextArch } : it,
              ),
            }
          : prev,
      );
      try {
        const res = await fetch('/api/vault/cosmetic/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ templateId: item.template_id, archived: nextArch, scope: syncScope }),
        });
        if (res.ok) {
          void loadData();
        }
      } catch {
        void loadData();
      }
    },
    [loadData, syncScope],
  );

  const scopedSummary = useMemo(() => {
    if (!data) return [];
    if (scope === 'all') return data.summary;
    return data.summary.filter((s) => s.group === scope);
  }, [data, scope]);

  const pillItems = useMemo(() => {
    const totalOwned =
      scope === 'stw'
        ? data?.totals.stw_owned
        : scope === 'locker'
          ? data?.totals.locker_owned
          : data?.totals.overall_owned;
    return [
      { id: 'all_types', label: 'All Types', count: totalOwned },
      ...scopedSummary.map((c) => ({
        id: c.key,
        label: c.shortLabel,
        count: c.owned,
      })),
    ];
  }, [data?.totals.locker_owned, data?.totals.overall_owned, data?.totals.stw_owned, scope, scopedSummary]);

  const isOverview = selectedCategory === 'all_types' && !search.trim() && ownership === 'all';
  const activeCategoryMeta = useMemo(
    () => scopedSummary.find((s) => s.key === selectedCategory) || null,
    [scopedSummary, selectedCategory],
  );

  const exportUrlPng = `/api/checker/${encodeURIComponent(accountId)}/render.png?scope=${scope}${
    !isOverview && activeCategoryMeta ? `&category=${encodeURIComponent(activeCategoryMeta.key)}` : ''
  }&ownership=${ownership}&page=${page}`;
  const exportUrlJson = `/api/checker/${encodeURIComponent(accountId)}/export?format=json&category=${encodeURIComponent(queryCategory)}&ownership=${ownership}`;
  const exportUrlCsv = `/api/checker/${encodeURIComponent(accountId)}/export?format=csv&category=${encodeURIComponent(queryCategory)}&ownership=${ownership}`;

  const detailRows: DetailRow[] = useMemo(() => {
    if (!selectedItem) return [];
    const rows: DetailRow[] = [
      {
        label: 'Rarity',
        value: selectedItem.series || selectedItem.rarity.charAt(0).toUpperCase() + selectedItem.rarity.slice(1),
        dotColor: rarityDotHex(selectedItem.rarity),
      },
      {
        label: selectedItem.hero_class ? 'Class' : 'Type',
        value: selectedItem.hero_class || selectedCategoryLabel(selectedItem.category, data?.summary || []),
      },
    ];
    if (selectedItem.power_level) {
      rows.push({
        label: 'Power Level',
        value: `PL ${selectedItem.power_level}${selectedItem.supercharger_level > 0 ? ` · Supercharged ${selectedItem.supercharger_level}` : ''}`,
      });
    } else {
      rows.push({
        label: 'Introduced',
        value: formatShortSeason(selectedItem.season_introduced),
      });
    }
    rows.push({
      label: 'Ownership',
      value: formatOwnership(selectedItem.ownership_state),
    });
    if (selectedItem.exclusive_reason) {
      rows.push({
        label: 'Collection',
        value: selectedItem.exclusive_reason,
      });
    }
    if (selectedItem.commander_perk) {
      rows.push({ label: 'Commander Perk', value: selectedItem.commander_perk });
    }
    if (selectedItem.standard_perk) {
      rows.push({ label: 'Standard Perk', value: selectedItem.standard_perk });
    }
    if (selectedItem.quantity > 1) {
      rows.push({ label: 'Quantity', value: selectedItem.quantity.toLocaleString() });
    }
    rows.push({ label: 'Item ID', value: selectedItem.normalized_asset_id, mono: true });
    return rows;
  }, [data?.summary, selectedItem]);

  const scopeOwned =
    scope === 'stw'
      ? data?.totals.stw_owned ?? 0
      : scope === 'locker'
        ? data?.totals.locker_owned ?? 0
        : data?.totals.overall_owned ?? 0;
  const scopeTotal =
    scope === 'stw'
      ? data?.totals.stw_total ?? 0
      : scope === 'locker'
        ? data?.totals.locker_total ?? 0
        : data?.totals.overall_total ?? 0;
  const scopePct = scopeTotal > 0 ? Math.round((scopeOwned / scopeTotal) * 1000) / 10 : 0;

  return (
    <div className="space-y-4 apple-fade-enter">
      {/* Compact Account Summary Card */}
      {!hideHeaderStats && data ? (
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 shadow-[0_2px_12px_rgba(0,0,0,0.24)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] text-[#F5F5F7] truncate">
                {data.display_name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[#8E8E93] tabular-nums">
                <span>Level {data.account_level.toLocaleString()}</span>
                <span aria-hidden="true">·</span>
                <span>PL {data.stw_stats.power_level}</span>
                <span aria-hidden="true">·</span>
                <span>Book {data.stw_stats.collection_book_level.toLocaleString()}</span>
                <span aria-hidden="true">·</span>
                <span>{data.founder_status}</span>
              </div>
            </div>

            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setExportOpen((p) => !p)}
                aria-label="Export options"
                className="w-9 h-9 rounded-full bg-[#2C2C2E] hover:bg-[#3A3A3C] flex items-center justify-center text-[#F5F5F7] transition-colors cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {exportOpen ? (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setExportOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 mt-2 z-40 w-48 rounded-2xl bg-[#2C2C2E] border border-white/[0.12] shadow-2xl p-1.5 text-[13px] text-[#F5F5F7]">
                    <a
                      href={exportUrlPng}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setExportOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/10"
                    >
                      <Download className="w-3.5 h-3.5 text-[#8E8E93]" />
                      Export Image (PNG)
                    </a>
                    <a
                      href={exportUrlJson}
                      onClick={() => setExportOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/10"
                    >
                      <Download className="w-3.5 h-3.5 text-[#8E8E93]" />
                      Download JSON
                    </a>
                    <a
                      href={exportUrlCsv}
                      onClick={() => setExportOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/10"
                    >
                      <Download className="w-3.5 h-3.5 text-[#8E8E93]" />
                      Download CSV
                    </a>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[12px] tabular-nums">
              <span className="text-[#8E8E93]">
                {scope === 'stw' ? 'Save the World' : scope === 'locker' ? 'Locker' : 'Collection'} Progress
              </span>
              <span className="font-medium text-[#F5F5F7]">
                {scopeOwned.toLocaleString()} / {scopeTotal.toLocaleString()} ({scopePct}%)
              </span>
            </div>
            <div className="h-[5px] w-full rounded-full bg-[#2C2C2E] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(scopePct > 0 ? 2 : 0, scopePct)}%`,
                  backgroundColor: scope === 'stw' ? '#30D158' : '#0A84FF',
                }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Horizontal Scrollable Category Pills + Quick Favorites/Archived & Sync Scope */}
      <div className="space-y-2.5">
        <AppleCategoryPills
          items={pillItems}
          activeId={selectedCategory}
          onSelect={(id) => {
            setSelectedCategory(id);
            setPage(1);
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setOwnership((prev) => (prev === 'favorites' ? 'all' : 'favorites'));
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-[12px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                ownership === 'favorites'
                  ? 'bg-[#FF375F]/15 border-[#FF375F]/40 text-[#FF375F]'
                  : 'bg-[#1C1C1E] border-white/[0.08] text-[#E5E5EA] hover:bg-[#2C2C2E]'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${ownership === 'favorites' ? 'fill-[#FF375F]' : ''}`} />
              Favorites
            </button>
            <button
              type="button"
              onClick={() => {
                setOwnership((prev) => (prev === 'archived' ? 'all' : 'archived'));
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-[12px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                ownership === 'archived'
                  ? 'bg-[#0A84FF]/15 border-[#0A84FF]/40 text-[#0A84FF]'
                  : 'bg-[#1C1C1E] border-white/[0.08] text-[#E5E5EA] hover:bg-[#2C2C2E]'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              Archived
            </button>
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl bg-[#1C1C1E] border border-white/[0.08] p-1 text-[11px]">
            <span className="px-2 text-[#8E8E93] whitespace-nowrap">Sync:</span>
            {(
              [
                { id: 'both', label: 'Offline + Online' },
                { id: 'offline', label: 'Offline' },
                { id: 'online', label: 'Online' },
              ] as Array<{ id: SyncScope; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSyncScope(opt.id)}
                className={`px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  syncScope === opt.id
                    ? 'bg-[#2C2C2E] text-[#F5F5F7]'
                    : 'text-[#8E8E93] hover:text-[#F5F5F7]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sticky Filter & Search Bar (Category Detail Grid Mode) */}
      {!isOverview ? (
        <div className="sticky top-[52px] z-20 -mx-4 px-4 sm:mx-0 sm:px-0 py-2.5 bg-[#0B0B0D]/85 backdrop-blur-md space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all_types');
                setSearch('');
                setOwnership('all');
                setPage(1);
              }}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0A84FF] hover:text-[#409CFF] cursor-pointer whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4" />
              All Types
            </button>

            <div className="text-[13px] font-medium text-[#F5F5F7] truncate">
              {ownership === 'favorites'
                ? 'Favorited Items'
                : ownership === 'archived'
                  ? 'Archived Items'
                  : activeCategoryMeta?.label || (scope === 'stw' ? 'All Save the World' : 'All Items')}
              {data ? (
                <span className="ml-1.5 text-[#8E8E93] tabular-nums">
                  {data.pagination.total_items.toLocaleString()}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
            <div className="lg:w-auto overflow-x-auto shrink-0">
              <AppleSegmentedControl<OwnershipFilter>
                size="sm"
                value={ownership}
                onChange={(next) => {
                  setOwnership(next);
                  setPage(1);
                }}
                options={[
                  { id: 'all', label: 'All' },
                  { id: 'owned', label: 'Owned' },
                  { id: 'slotted', label: 'Slotted' },
                  { id: 'favorites', label: 'Favorites' },
                  { id: 'archived', label: 'Archived' },
                  { id: 'missing', label: 'Missing' },
                ]}
              />
            </div>

            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, hero class, or season…"
                className="w-full h-8 rounded-[10px] bg-[#1C1C1E] border border-white/[0.08] pl-8 pr-3 text-[13px] text-[#F5F5F7] placeholder-[#8E8E93] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Content Area: Bento Overview OR 3/6-col Item Grid */}
      {isOverview ? (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
          {!data && loading
            ? Array.from({ length: scope === 'stw' ? 9 : 12 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[190px] rounded-2xl bg-[#1C1C1E] border border-white/[0.06] animate-pulse"
                />
              ))
            : scopedSummary.map((cat) => (
                <AppleBentoCategoryCard
                  key={cat.key}
                  icon={cat.icon}
                  title={cat.shortLabel}
                  owned={cat.owned}
                  total={cat.total}
                  percent={cat.percent}
                  accentColor={cat.group === 'stw' ? '#30D158' : '#0A84FF'}
                  thumbnails={cat.thumbnails}
                  onClick={() => {
                    setSelectedCategory(cat.key);
                    setPage(1);
                  }}
                />
              ))}
        </div>
      ) : (
        <div className="space-y-4">
          {loading && !data?.items.length ? (
            <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {Array.from({ length: 18 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-[3/4] rounded-xl bg-[#1C1C1E] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : data && data.items.length === 0 ? (
            <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] py-14 text-center">
              <div className="text-[15px] font-medium text-[#F5F5F7]">No items match</div>
              <div className="mt-1 text-[13px] text-[#8E8E93]">
                Try changing the filter or clearing your search.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {(data?.items || []).map((item) => {
                const subtitle = item.power_level
                  ? `PL ${item.power_level}`
                  : formatShortSeason(item.season_introduced);
                const iconMeta = data?.summary.find((s) => s.key === item.category)?.icon || 'layers';
                return (
                  <AppleItemCard
                    key={item.template_id}
                    name={item.name}
                    subtitle={subtitle}
                    rarity={item.rarity}
                    iconUrl={item.icon_url}
                    iconFallback={iconMeta}
                    dimmed={item.ownership_state === 'MISSING'}
                    isFavorite={Boolean(item.is_favorite)}
                    isArchived={Boolean(item.is_archived)}
                    onClick={() => setSelectedItem(item)}
                  />
                );
              })}
            </div>
          )}

          {/* Clean Pagination Controls */}
          {data && data.pagination.total_pages > 1 ? (
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-9 px-4 rounded-xl bg-[#1C1C1E] border border-white/[0.08] text-[13px] font-medium text-[#F5F5F7] disabled:opacity-35 hover:bg-[#2C2C2E] transition-colors cursor-pointer"
              >
                Previous
              </button>
              <span className="text-[12px] tabular-nums text-[#8E8E93]">
                Page {data.pagination.page} of {data.pagination.total_pages}
              </span>
              <button
                type="button"
                disabled={page >= data.pagination.total_pages}
                onClick={() => setPage((p) => Math.min(data.pagination.total_pages, p + 1))}
                className="h-9 px-4 rounded-xl bg-[#1C1C1E] border border-white/[0.08] text-[13px] font-medium text-[#F5F5F7] disabled:opacity-35 hover:bg-[#2C2C2E] transition-colors cursor-pointer"
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* iOS Slide-Up Detail Sheet */}
      <AppleDetailSheet
        open={Boolean(selectedItem)}
        onClose={() => setSelectedItem(null)}
        title={selectedItem?.name || ''}
        subtitle={
          selectedItem
            ? `${selectedItem.power_level ? `PL ${selectedItem.power_level}` : formatShortSeason(selectedItem.season_introduced)} · ${formatOwnership(selectedItem.ownership_state)}`
            : undefined
        }
        rarity={selectedItem?.rarity || 'common'}
        iconUrl={selectedItem?.icon_url}
        iconFallback={
          selectedItem ? data?.summary.find((s) => s.key === selectedItem.category)?.icon || 'layers' : 'layers'
        }
        rows={detailRows}
        extraSection={
          selectedItem && selectedItem.perks.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-[#8E8E93] px-1">Weapon Perk Rolls</div>
              <div className="rounded-2xl bg-[#2C2C2E]/65 border border-white/[0.06] divide-y divide-white/[0.07]">
                {selectedItem.perks.map((perk, idx) => (
                  <div
                    key={`${perk}-${idx}`}
                    className="flex items-center justify-between px-4 py-2.5 text-[13px]"
                  >
                    <span className="text-[#8E8E93]">Slot {idx + 1}</span>
                    <span className="font-medium text-[#F5F5F7]">{perk}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null
        }
        isFavorite={Boolean(selectedItem?.is_favorite)}
        isArchived={Boolean(selectedItem?.is_archived)}
        syncScopeLabel={
          syncScope === 'both' ? 'Offline + Online' : syncScope === 'offline' ? 'Offline Only' : 'Online Only'
        }
        onToggleFavorite={selectedItem ? () => void handleToggleFavorite(selectedItem) : undefined}
        onToggleArchive={selectedItem ? () => void handleToggleArchive(selectedItem) : undefined}
        copyJsonPayload={selectedItem || undefined}
      />
    </div>
  );
}

function selectedCategoryLabel(key: string, summary: CategorySummaryRow[]): string {
  return summary.find((s) => s.key === key)?.label || key;
}
