import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Image as ImageIcon, Loader2, RefreshCw } from 'lucide-react';

const CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Cosmetics' },
  { value: 'skins', label: 'Skins' },
  { value: 'back_blings', label: 'Back Blings' },
  { value: 'pickaxes', label: 'Pickaxes' },
  { value: 'gliders', label: 'Gliders' },
  { value: 'emotes', label: 'Emotes' },
  { value: 'builtin_emotes', label: 'Built-in Emotes' },
  { value: 'wraps', label: 'Wraps' },
  { value: 'contrails', label: 'Contrails' },
  { value: 'kicks', label: 'Kicks' },
  { value: 'exclusives', label: 'Exclusives' },
];

const SORTS: Array<{ value: string; label: string }> = [
  { value: 'rarity_desc', label: 'Rarity (high → low)' },
  { value: 'season_asc', label: 'Season (oldest first)' },
  { value: 'alphabetical', label: 'Alphabetical' },
];

const BUILD_OPTIONS = ['', '14.60', '17.50', '20.40', '24.40', '27.00', '31.40', '33.00', '40.00', '44.10'];

export function LockerCardGenerator() {
  const [category, setCategory] = useState('all');
  const [sortBy, setSortBy] = useState('rarity_desc');
  const [columns, setColumns] = useState('');
  const [showNames, setShowNames] = useState(true);
  const [showSeasonBadges, setShowSeasonBadges] = useState(true);
  const [showVariantCounts, setShowVariantCounts] = useState(true);
  const [excludeSpraysEmojis, setExcludeSpraysEmojis] = useState(true);
  const [targetBuild, setTargetBuild] = useState('14.60');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageInfo, setImageInfo] = useState<{ width: number; height: number; bytes: number } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [page, setPage] = useState(1);
  const [pageInfo, setPageInfo] = useState<{
    page: number;
    totalPages: number;
    totalItems: number;
    pageSize: number;
  } | null>(null);
  const currentUrlRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('category', category);
    params.set('sort_by', sortBy);
    if (columns.trim()) params.set('columns', columns.trim());
    params.set('show_names', showNames ? '1' : '0');
    params.set('show_season_badges', showSeasonBadges ? '1' : '0');
    params.set('show_variant_counts', showVariantCounts ? '1' : '0');
    params.set('exclude_sprays_emojis', excludeSpraysEmojis ? '1' : '0');
    if (targetBuild) params.set('target_build', targetBuild);
    params.set('page', String(page));
    return params.toString();
  }, [category, sortBy, columns, showNames, showSeasonBadges, showVariantCounts, excludeSpraysEmojis, targetBuild, page]);

  useEffect(() => {
    setPage(1);
  }, [category, sortBy, columns, showNames, showSeasonBadges, showVariantCounts, excludeSpraysEmojis, targetBuild]);

  const loadPreview = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`/api/vault/locker-image?${queryString}`, {
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!resp.ok) {
        let message = `Could not render locker PNG (HTTP ${resp.status}).`;
        try {
          const data = (await resp.json()) as { error?: string };
          if (data.error) message = data.error;
        } catch {
          // non-JSON error
        }
        throw new Error(message);
      }
      const blob = await resp.blob();
      if (requestId !== requestIdRef.current) return;
      const nextUrl = URL.createObjectURL(blob);
      if (currentUrlRef.current) URL.revokeObjectURL(currentUrlRef.current);
      currentUrlRef.current = nextUrl;
      setPreviewUrl(nextUrl);
      const parsedTotalPages = Number(resp.headers.get('x-locker-total-pages') || '1');
      const parsedPage = Number(resp.headers.get('x-locker-page') || String(page));
      const parsedTotalItems = Number(resp.headers.get('x-locker-total-items') || '0');
      const parsedPageSize = Number(resp.headers.get('x-locker-page-size') || '500');
      const safePage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
      setPageInfo({
        page: safePage,
        totalPages: Number.isFinite(parsedTotalPages) && parsedTotalPages > 0 ? parsedTotalPages : 1,
        totalItems: Number.isFinite(parsedTotalItems) && parsedTotalItems > 0 ? parsedTotalItems : 0,
        pageSize: Number.isFinite(parsedPageSize) && parsedPageSize > 0 ? parsedPageSize : 500,
      });
      if (safePage !== page) setPage(safePage);
      const bitmap = await createImageBitmap(blob).catch(() => null);
      setImageInfo({
        width: bitmap?.width ?? 0,
        height: bitmap?.height ?? 0,
        bytes: blob.size,
      });
      bitmap?.close();
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Could not render locker PNG.');
      setPreviewUrl(null);
      setImageInfo(null);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [queryString, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPreview();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [loadPreview, reloadTick]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (currentUrlRef.current) URL.revokeObjectURL(currentUrlRef.current);
    },
    [],
  );

  return (
    <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-[0_2px_12px_rgba(0,0,0,0.24)] apple-fade-enter">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
              Locker Card Generator
            </h2>
          </div>
          <p className="mt-0.5 text-[13px] text-[#8E8E93]">
            Standalone AK47-style PNG rendered only from your native Project R athena &amp; common_core profiles.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-[#2C2C2E] text-[11px] text-[#AEAEB2]">
          Native profile only · no Raika / Fortnite.GG
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="space-y-1.5 block">
          <span className="text-[11px] font-medium text-[#AEAEB2]">Category</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
          >
            {CATEGORIES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5 block">
          <span className="text-[11px] font-medium text-[#AEAEB2]">Sort</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
          >
            {SORTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5 block">
          <span className="text-[11px] font-medium text-[#AEAEB2]">Columns (auto if blank)</span>
          <input
            type="number"
            min={1}
            max={24}
            value={columns}
            onChange={(e) => setColumns(e.target.value)}
            placeholder="Auto: 8 / 10 / 12 / 15"
            className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white placeholder-[#636366] focus:outline-none focus:border-[#0A84FF]"
          />
        </label>
        <label className="space-y-1.5 block">
          <span className="text-[11px] font-medium text-[#AEAEB2]">Target build</span>
          <select
            value={targetBuild}
            onChange={(e) => setTargetBuild(e.target.value)}
            className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
          >
            {BUILD_OPTIONS.map((version) => (
              <option key={version || 'all'} value={version}>
                {version || 'All supported builds'}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2 text-[12px] text-[#E5E5EA]">
          <input
            type="checkbox"
            checked={showNames}
            onChange={(e) => setShowNames(e.target.checked)}
            className="accent-[#0A84FF]"
          />
          Show names
        </label>
        <label className="flex items-center gap-2 text-[12px] text-[#E5E5EA]">
          <input
            type="checkbox"
            checked={showSeasonBadges}
            onChange={(e) => setShowSeasonBadges(e.target.checked)}
            className="accent-[#0A84FF]"
          />
          Season / OG badges
        </label>
        <label className="flex items-center gap-2 text-[12px] text-[#E5E5EA]">
          <input
            type="checkbox"
            checked={showVariantCounts}
            onChange={(e) => setShowVariantCounts(e.target.checked)}
            className="accent-[#0A84FF]"
          />
          Variant counts
        </label>
        {category === 'emotes' ? (
          <label className="flex items-center gap-2 text-[12px] text-[#E5E5EA]">
            <input
              type="checkbox"
              checked={excludeSpraysEmojis}
              onChange={(e) => setExcludeSpraysEmojis(e.target.checked)}
              className="accent-[#0A84FF]"
            />
            Exclude sprays &amp; emojis
          </label>
        ) : null}
        {category === 'builtin_emotes' ? (
          <span className="text-[11px] text-[#8E8E93]">
            Shown separately from regular Emotes. Each one belongs to its owner cosmetic.
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setReloadTick((v) => v + 1)}
          disabled={loading}
          className="h-8 px-3.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-50 text-[12px] font-medium text-[#F5F5F7] inline-flex items-center gap-1.5"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Refresh Preview
        </button>
        {previewUrl ? (
          <a
            href={previewUrl}
            download={`locker-${category}${(pageInfo?.totalPages ?? 1) > 1 ? `-page-${pageInfo?.page ?? page}` : ''}.png`}
            className="h-8 px-3.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] text-[12px] font-semibold text-white inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download PNG
          </a>
        ) : (
          <button
            type="button"
            disabled
            className="h-8 px-3.5 rounded-xl bg-[#0A84FF] opacity-50 text-[12px] font-semibold text-white inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download PNG
          </button>
        )}
        {imageInfo && imageInfo.width > 0 ? (
          <span className="text-[11px] text-[#8E8E93] tabular-nums">
            {imageInfo.width}×{imageInfo.height} · {Math.max(1, Math.round(imageInfo.bytes / 1024))} KB
          </span>
        ) : null}
        {pageInfo && pageInfo.totalPages > 1 ? (
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={loading || pageInfo.page <= 1}
              className="h-8 px-3 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-40 text-[12px] font-medium text-[#F5F5F7]"
            >
              Previous
            </button>
            <span className="text-[11px] text-[#AEAEB2] tabular-nums">
              Page {pageInfo.page} / {pageInfo.totalPages} · Showing{' '}
              {Math.min(pageInfo.totalItems, (pageInfo.page - 1) * pageInfo.pageSize + 1)}–
              {Math.min(pageInfo.totalItems, pageInfo.page * pageInfo.pageSize)} of {pageInfo.totalItems}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(pageInfo.totalPages, p + 1))}
              disabled={loading || pageInfo.page >= pageInfo.totalPages}
              className="h-8 px-3 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-40 text-[12px] font-medium text-[#F5F5F7]"
            >
              Next
            </button>
          </div>
        ) : pageInfo && pageInfo.totalItems > 0 ? (
          <span className="text-[11px] text-[#8E8E93] tabular-nums">
            {pageInfo.totalItems.toLocaleString()} items
          </span>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-lg border border-[#FF453A]/30 bg-[#FF453A]/10 px-3 py-2.5 text-xs text-[#FF6961] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="rounded-xl border border-white/[0.08] bg-[#0D0F14] min-h-[220px] flex items-center justify-center overflow-hidden">
        {loading && !previewUrl ? (
          <div className="flex items-center gap-2 text-xs text-[#8E8E93] py-12">
            <Loader2 className="w-4 h-4 animate-spin" />
            Rendering native locker PNG...
          </div>
        ) : previewUrl ? (
          <img
            src={previewUrl}
            alt="Project R locker card preview"
            className="w-full h-auto block"
          />
        ) : (
          <p className="text-xs text-[#8E8E93] py-12 px-4 text-center">
            No preview available. Start ProjectR-Backend and click Refresh Preview.
          </p>
        )}
      </div>
    </div>
  );
}
