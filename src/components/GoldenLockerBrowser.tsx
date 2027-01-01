import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  Eye,
  EyeOff,
  Flag,
  Gem,
  Gift,
  Grid3X3,
  Heart,
  List,
  Lock,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  Sparkles,
  Star,
  Ticket,
  Trophy,
  X,
} from 'lucide-react';

type AcquisitionMethodId =
  | 'og_season_1'
  | 'exclusive_promo'
  | 'battle_pass'
  | 'stw_founder'
  | 'competitive_ranked'
  | 'item_shop'
  | 'crew'
  | 'free_event'
  | 'unreleased';

interface AcquisitionInfo {
  id: AcquisitionMethodId;
  label: string;
  shortLabel: string;
  detail: string;
  sourceStatus: 'RELEASED' | 'UNRELEASED_IN_FILES';
  accentHex: string;
  isVaulted: boolean;
  daysSinceLastShop: number | null;
  priceVbucks: number | null;
  seasonLabel: string;
}

interface CosmeticVariantChannel {
  channel: string;
  active: string;
  owned: string[];
}

interface BannerColorDef {
  id: string;
  templateId: string;
  name: string;
  hex: string;
  secondaryHex: string;
  category: 'Gold' | 'Classic' | 'Exclusive' | 'Vibrant';
}

interface GoldenCatalogItem {
  id: string;
  templateId: string;
  name: string;
  backendType: string;
  category: string;
  rarity: string;
  series: string | null;
  iconUrl: string | null;
  fallbackIconUrl: string | null;
  seasonNum: number;
  introductionText: string;
  priceVbucks: number;
  styleCount: number;
  exclusive: boolean;
  ogReason: string | null;
  isReleased: boolean;
  shopDays?: number;
  lastShopDate?: string | null;
  acquisition: AcquisitionInfo;
  sourceStatus: 'RELEASED' | 'UNRELEASED_IN_FILES';
  variants: CosmeticVariantChannel[];
  variantTokens: string[];
  unlockedVariants: number;
  totalVariants: number;
  profileSource: 'athena' | 'athena + common_core';
  isFavorite: boolean;
  isArchived: boolean;
  isGuaranteedBanner?: boolean;
}

interface GoldenSummaryCounts {
  totalUnlocked: number;
  ogAndExclusives: number;
  rareBanners: number;
  battlePass: number;
  promoHardware: number;
  stwFounders: number;
  competitiveRanked: number;
  itemShop: number;
  crew: number;
  freeEvents: number;
  unreleasedInFiles: number;
  totalBanners: number;
}

interface GoldenApiResponse {
  ok: boolean;
  items: GoldenCatalogItem[];
  totalFiltered: number;
  page: number;
  limit: number;
  totalPages: number;
  summaryCounts: GoldenSummaryCounts;
  acquisitionCounts: Record<AcquisitionMethodId, number>;
  acquisitionMeta: Record<
    AcquisitionMethodId,
    { label: string; shortLabel: string; accentHex: string; description: string }
  >;
  categoryCounts: Record<string, number>;
  bannerColors: BannerColorDef[];
  selectedBannerIcon: string;
  selectedBannerColor: string;
  grantUnreleasedAssets: boolean;
  buildVersion: string;
  error?: string;
}

const CATEGORY_TABS: Array<{ id: string; label: string; countKey: string }> = [
  { id: 'all', label: 'All Unlocked', countKey: 'all' },
  { id: 'exclusives', label: 'OG & Exclusives', countKey: 'exclusives' },
  { id: 'banners', label: 'Banners', countKey: 'Banners' },
  { id: 'outfits', label: 'Outfits', countKey: 'Outfits' },
  { id: 'back_blings', label: 'Back Blings', countKey: 'Back Blings' },
  { id: 'pickaxes', label: 'Pickaxes', countKey: 'Pickaxes' },
  { id: 'gliders', label: 'Gliders', countKey: 'Gliders' },
  { id: 'wraps', label: 'Wraps', countKey: 'Wraps' },
  { id: 'emotes', label: 'Emotes', countKey: 'Emotes' },
  { id: 'kicks', label: 'Kicks', countKey: 'Kicks' },
  { id: 'jam_tracks', label: 'Jam Tracks', countKey: 'Jam Tracks' },
  { id: 'instruments', label: 'Instruments', countKey: 'Instruments' },
  { id: 'vehicles', label: 'Cars', countKey: 'Vehicles' },
  { id: 'lego', label: 'LEGO', countKey: 'LEGO' },
  { id: 'loading_screens', label: 'Loading', countKey: 'Loading Screens' },
  { id: 'music_packs', label: 'Music', countKey: 'Music Packs' },
];

const ACQUISITION_ORDER: AcquisitionMethodId[] = [
  'og_season_1',
  'exclusive_promo',
  'battle_pass',
  'stw_founder',
  'competitive_ranked',
  'item_shop',
  'crew',
  'free_event',
  'unreleased',
];

function AcquisitionIcon({ id, className }: { id: AcquisitionMethodId; className?: string }) {
  switch (id) {
    case 'og_season_1':
      return <Crown className={className} />;
    case 'exclusive_promo':
      return <Gem className={className} />;
    case 'battle_pass':
      return <Ticket className={className} />;
    case 'stw_founder':
      return <Shield className={className} />;
    case 'competitive_ranked':
      return <Trophy className={className} />;
    case 'item_shop':
      return <ShoppingBag className={className} />;
    case 'crew':
      return <Star className={className} />;
    case 'free_event':
      return <Gift className={className} />;
    case 'unreleased':
      return <Lock className={className} />;
  }
}

function getBadgeStyle(acq: AcquisitionInfo): string {
  switch (acq.id) {
    case 'og_season_1':
      return 'border-[#F6E27A]/65 bg-[#3A2D0C]/90 text-[#F6E27A]';
    case 'exclusive_promo':
      return 'border-[#E5C158]/60 bg-[#2C2410]/90 text-[#E5C158]';
    case 'battle_pass':
      return 'border-[#D4AF37]/50 bg-[#241E0F]/90 text-[#E8D284]';
    case 'stw_founder':
      return 'border-[#C49A45]/55 bg-[#261D0D]/90 text-[#DFBE6E]';
    case 'competitive_ranked':
      return 'border-[#F2C94C]/60 bg-[#2B220B]/90 text-[#F6D76B]';
    case 'crew':
      return 'border-[#E6D28C]/50 bg-[#222017]/90 text-[#EFE0A8]';
    case 'free_event':
      return 'border-[#D6CEBA]/40 bg-[#1F1F1D]/90 text-[#E6E0D2]';
    case 'unreleased':
      return 'border-[#67E8F9]/55 bg-[#0C252E]/90 text-[#7CEEFF]';
    case 'item_shop':
    default:
      return 'border-[#9A9589]/40 bg-[#1B1B1F]/90 text-[#D4CEC0]';
  }
}

function CosmeticThumb({
  item,
  bannerBgHex,
  bannerSecondaryHex,
  size = 'md',
}: {
  item: GoldenCatalogItem;
  bannerBgHex: string;
  bannerSecondaryHex: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [srcIdx, setSrcIdx] = useState(0);
  const sources = useMemo(() => {
    const arr: string[] = [];
    if (item.iconUrl) arr.push(item.iconUrl);
    if (item.fallbackIconUrl && item.fallbackIconUrl !== item.iconUrl) arr.push(item.fallbackIconUrl);
    return arr;
  }, [item.iconUrl, item.fallbackIconUrl]);

  useEffect(() => {
    setSrcIdx(0);
  }, [item.id, item.iconUrl, item.fallbackIconUrl]);

  const isBanner = item.category === 'Banners' || item.backendType === 'BannerToken';
  const currentSrc = srcIdx < sources.length ? sources[srcIdx] : null;
  const dimClass = size === 'sm' ? 'w-12 h-12' : size === 'lg' ? 'w-32 h-32' : 'w-full aspect-square';

  if (isBanner) {
    return (
      <div
        className={`${dimClass} relative overflow-hidden rounded-xl border border-[#D4AF37]/35 flex items-center justify-center shrink-0`}
        style={{
          background: `radial-gradient(circle at 32% 28%, ${bannerBgHex} 0%, ${bannerSecondaryHex} 100%)`,
        }}
      >
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(135deg, rgba(255,255,255,0.16) 0%, transparent 45%, rgba(0,0,0,0.28) 100%)',
          }}
        />
        {currentSrc ? (
          <img
            src={currentSrc}
            alt={item.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setSrcIdx((i) => i + 1)}
            className="relative z-10 w-[68%] h-[68%] object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]"
          />
        ) : (
          <div className="relative z-10 flex flex-col items-center justify-center text-[#F8F5EC]/90">
            <Flag className={size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-12 h-12' : 'w-9 h-9'} />
            {size !== 'sm' && (
              <span className="mt-1 text-[10px] font-mono tracking-wider opacity-85 uppercase">
                {item.id.slice(0, 6)}
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`${dimClass} relative overflow-hidden rounded-xl border border-[#D4AF37]/20 flex items-center justify-center shrink-0 bg-[#181A22]`}
      style={{
        background:
          item.sourceStatus === 'UNRELEASED_IN_FILES'
            ? 'radial-gradient(circle at 50% 40%, rgba(103, 232, 249, 0.14), rgba(18, 19, 24, 0.98) 72%)'
            : item.acquisition.id === 'og_season_1' || item.acquisition.id === 'exclusive_promo'
              ? 'radial-gradient(circle at 50% 40%, rgba(246, 226, 122, 0.18), rgba(18, 19, 24, 0.98) 72%)'
              : 'radial-gradient(circle at 50% 40%, rgba(212, 175, 55, 0.1), rgba(18, 19, 24, 0.98) 72%)',
      }}
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt={item.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setSrcIdx((i) => i + 1)}
          className="w-[86%] h-[86%] object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.55)]"
        />
      ) : (
        <div className="flex flex-col items-center justify-center text-[#D4AF37]/75">
          <Sparkles className={size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-12 h-12' : 'w-8 h-8'} />
        </div>
      )}
    </div>
  );
}

export function GoldenLockerBrowser() {
  const [data, setData] = useState<GoldenApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState('all');
  const [acquisition, setAcquisition] = useState<AcquisitionMethodId | 'all'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'rarity' | 'price' | 'season' | 'alphabetical'>('rarity');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const [includeUnreleased, setIncludeUnreleased] = useState<boolean>(false);
  const [togglingUnreleased, setTogglingUnreleased] = useState(false);

  const [bannerColors, setBannerColors] = useState<BannerColorDef[]>([]);
  const [previewColorId, setPreviewColorId] = useState('DefaultColor17');
  const [activeBannerIcon, setActiveBannerIcon] = useState('BRS1Level10');
  const [savingBanner, setSavingBanner] = useState(false);

  const [selectedItem, setSelectedItem] = useState<GoldenCatalogItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 240);
    return () => clearTimeout(t);
  }, [searchInput]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const loadCatalog = useCallback(
    async (opts?: { page?: number; incUnreleased?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set('category', category);
        params.set('acquisition', acquisition);
        params.set('sort', sort);
        params.set('page', String(opts?.page ?? page));
        params.set('limit', viewMode === 'list' ? '60' : '48');
        if (search) params.set('search', search);
        if (opts?.incUnreleased !== undefined) {
          params.set('includeUnreleased', String(opts.incUnreleased));
        }
        const res = await fetch(`/api/locker/golden-catalog?${params.toString()}`);
        const json = (await res.json()) as GoldenApiResponse;
        if (!res.ok || !json.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setData(json);
        setBannerColors(json.bannerColors || []);
        if (opts?.incUnreleased === undefined) {
          setIncludeUnreleased(Boolean(json.grantUnreleasedAssets));
        }
        if (json.selectedBannerColor) setPreviewColorId(json.selectedBannerColor);
        if (json.selectedBannerIcon) setActiveBannerIcon(json.selectedBannerIcon);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Golden Locker.');
      } finally {
        setLoading(false);
      }
    },
    [category, acquisition, sort, page, viewMode, search],
  );

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (!selectedItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedItem]);

  const activeColor = useMemo(() => {
    return (
      bannerColors.find((c) => c.id === previewColorId) ||
      bannerColors[0] || {
        id: 'DefaultColor17',
        templateId: 'HomebaseBannerColor:DefaultColor17',
        name: 'Imperial Gold',
        hex: '#D4AF37',
        secondaryHex: '#8C6A14',
        category: 'Gold' as const,
      }
    );
  }, [bannerColors, previewColorId]);

  const handleToggleUnreleased = async () => {
    if (togglingUnreleased) return;
    const next = !includeUnreleased;
    setTogglingUnreleased(true);
    try {
      const res = await fetch('/api/vault/unreleased-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grantUnreleasedAssets: next }),
      });
      const json = (await res.json()) as { ok?: boolean; grantUnreleasedAssets?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Toggle failed');
      setIncludeUnreleased(next);
      showToast(
        next
          ? 'Unreleased in-file assets enabled in athena profile.'
          : 'Unreleased in-file assets excluded (Released Only).',
      );
      await loadCatalog({ page: 1, incUnreleased: next });
      setPage(1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update toggle.');
    } finally {
      setTogglingUnreleased(false);
    }
  };

  const handleSaveBanner = async (bannerIcon: string, bannerColor: string) => {
    setSavingBanner(true);
    try {
      const res = await fetch('/api/vault/banner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bannerIcon, bannerColor }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        selectedBannerIcon?: string;
        selectedBannerColor?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to save banner');
      setActiveBannerIcon(json.selectedBannerIcon || bannerIcon);
      setPreviewColorId(json.selectedBannerColor || bannerColor);
      showToast(`Banner updated: ${json.selectedBannerIcon || bannerIcon}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save banner.');
    } finally {
      setSavingBanner(false);
    }
  };

  const handleToggleFavorite = async (item: GoldenCatalogItem) => {
    setActionBusy(true);
    try {
      const res = await fetch('/api/vault/favorite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: item.templateId }),
      });
      if (!res.ok) throw new Error('Favorite update failed.');
      showToast(item.isFavorite ? `Removed ${item.name} from favorites.` : `Favorited ${item.name}.`);
      setSelectedItem((cur) => (cur && cur.id === item.id ? { ...cur, isFavorite: !cur.isFavorite } : cur));
      await loadCatalog();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update favorite.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleEquipItem = async (item: GoldenCatalogItem) => {
    if (item.category === 'Banners' || item.backendType === 'BannerToken') {
      await handleSaveBanner(item.id, activeColor.id);
      return;
    }
    setActionBusy(true);
    try {
      const res = await fetch('/api/vault/equip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: item.templateId }),
      });
      if (!res.ok) throw new Error('Equip failed.');
      showToast(`Equipped ${item.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not equip item.');
    } finally {
      setActionBusy(false);
    }
  };

  const summary = data?.summaryCounts;

  const statCards = [
    {
      label: 'Total Unlocked',
      value: summary?.totalUnlocked ?? 0,
      sub: `Build v${data?.buildVersion || '44.10'}`,
      icon: Sparkles,
      accent: '#F6E27A',
    },
    {
      label: 'OG & Exclusives',
      value: summary?.ogAndExclusives ?? 0,
      sub: 'S1, OG & Promos',
      icon: Crown,
      accent: '#E5C158',
    },
    {
      label: 'Rare Banners',
      value: summary?.rareBanners ?? 0,
      sub: `${summary?.totalBanners ?? 0} total icons`,
      icon: Flag,
      accent: '#D4AF37',
    },
    {
      label: 'Battle Pass',
      value: summary?.battlePass ?? 0,
      sub: 'Ch1 S1 – Latest',
      icon: Ticket,
      accent: '#E8D284',
    },
    {
      label: 'Promo / Hardware',
      value: summary?.promoHardware ?? 0,
      sub: 'Console, GPU, Retail',
      icon: Gem,
      accent: '#DFBE6E',
    },
    {
      label: 'Unreleased / In-Files',
      value: summary?.unreleasedInFiles ?? 0,
      sub: includeUnreleased ? 'Granted in profile' : 'Excluded cleanly',
      icon: Lock,
      accent: '#67E8F9',
    },
  ];

  return (
    <div className="gold-shell overflow-hidden apple-fade-enter">
      <div className="gold-metallic-bar w-full" />

      <div className="p-5 md:p-6 space-y-5">
        {/* Header */}
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C158]">
                <Crown className="w-3.5 h-3.5" />
                Golden Luxury Vault
              </span>
              <span className="text-[11px] font-mono text-[#9A9589]">
                athena + common_core MCP Sync
              </span>
            </div>
            <h2 className="gold-display gold-text text-2xl md:text-3xl font-bold leading-tight">
              Master Locker &amp; Banner Registry
            </h2>
            <p className="text-xs md:text-sm text-[#B8B2A4] max-w-2xl">
              Every supported cosmetic, OG edit style, rare banner, and VariantToken with verified factual acquisition badges.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleUnreleased}
              disabled={togglingUnreleased}
              className={`h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition border ${
                includeUnreleased
                  ? 'border-[#67E8F9]/60 bg-[#0D2A33] text-[#7CEEFF]'
                  : 'border-[#D4AF37]/30 bg-[#181A22] text-[#D6CEBA] hover:border-[#E5C158]/60'
              }`}
              title="Toggle grantUnreleasedAssets inside the generated athena MCP profile"
            >
              {includeUnreleased ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {includeUnreleased ? 'Unreleased: ON' : 'Released Only'}
            </button>

            <a
              href="/api/vault/athena?download=1"
              className="gold-btn-ghost h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              athena.json
            </a>

            <a
              href="/api/vault/common-core?download=1"
              className="gold-btn-ghost h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              common_core.json
            </a>

            <button
              type="button"
              onClick={() => void loadCatalog()}
              disabled={loading}
              className="gold-btn h-9 px-3.5 rounded-xl text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {statCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="gold-surface rounded-xl p-3.5 flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#A9A293] leading-tight">
                    {card.label}
                  </span>
                  <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: card.accent }} />
                </div>
                <div>
                  <div
                    className="text-xl font-bold tracking-tight tabular-nums leading-none"
                    style={{ color: card.accent }}
                  >
                    {card.value.toLocaleString()}
                  </div>
                  <div className="mt-1 text-[10px] text-[#8A8478] truncate">{card.sub}</div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Search & Toolbar */}
        <div className="gold-surface rounded-2xl p-3.5 flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#D4AF37]/80 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search cosmetics, banners, CID/BID template IDs, or acquisition source..."
              className="w-full h-9 pl-9 pr-9 rounded-xl bg-[#0C0D11] border border-[#D4AF37]/25 focus:border-[#F6E27A]/70 focus:outline-none text-xs md:text-sm text-[#F8F5EC] placeholder:text-[#6E6A60]"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9A9589] hover:text-[#F8F5EC] cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as 'rarity' | 'price' | 'season' | 'alphabetical');
                setPage(1);
              }}
              aria-label="Sort cosmetics"
              className="h-9 px-3 rounded-xl bg-[#0C0D11] border border-[#D4AF37]/25 text-xs font-medium text-[#F8F5EC] focus:outline-none focus:border-[#F6E27A]/70 cursor-pointer"
            >
              <option value="rarity">Sort: Exclusives &amp; Rarity</option>
              <option value="season">Sort: Oldest Season First</option>
              <option value="price">Sort: V-Bucks Price</option>
              <option value="alphabetical">Sort: A – Z</option>
            </select>

            <div className="inline-flex rounded-xl border border-[#D4AF37]/25 bg-[#0C0D11] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-medium cursor-pointer transition ${
                  viewMode === 'grid'
                    ? 'bg-[#D4AF37] text-[#100E08]'
                    : 'text-[#A9A293] hover:text-[#F8F5EC]'
                }`}
                aria-label="Grid view"
              >
                <Grid3X3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-medium cursor-pointer transition ${
                  viewMode === 'list'
                    ? 'bg-[#D4AF37] text-[#100E08]'
                    : 'text-[#A9A293] hover:text-[#F8F5EC]'
                }`}
                aria-label="List view"
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            const count =
              tab.id === 'exclusives'
                ? summary?.ogAndExclusives
                : data?.categoryCounts?.[tab.countKey];
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setCategory(tab.id);
                  setPage(1);
                }}
                className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition border ${
                  active
                    ? 'bg-gradient-to-r from-[#F6E27A] via-[#D4AF37] to-[#B08420] text-[#100E08] border-[#F6E27A]'
                    : 'bg-[#15161D] text-[#C8C1B2] border-[#D4AF37]/20 hover:border-[#E5C158]/55 hover:text-[#F8F5EC]'
                }`}
              >
                {tab.id === 'banners' && <Flag className="w-3 h-3" />}
                {tab.id === 'exclusives' && <Crown className="w-3 h-3" />}
                <span>{tab.label}</span>
                {typeof count === 'number' && (
                  <span
                    className={`text-[10px] font-mono tabular-nums ${
                      active ? 'text-[#2C2208]' : 'text-[#8F897B]'
                    }`}
                  >
                    {count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Acquisition Method Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          <button
            type="button"
            onClick={() => {
              setAcquisition('all');
              setPage(1);
            }}
            className={`h-7 px-2.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition ${
              acquisition === 'all'
                ? 'border-[#F6E27A]/75 bg-[#2A220E] text-[#F6E27A]'
                : 'border-white/10 bg-[#14151B] text-[#A9A293] hover:border-[#D4AF37]/40 hover:text-[#F8F5EC]'
            }`}
          >
            All Sources
          </button>
          {ACQUISITION_ORDER.map((methodId) => {
            const meta = data?.acquisitionMeta?.[methodId];
            const count = data?.acquisitionCounts?.[methodId] ?? 0;
            const active = acquisition === methodId;
            return (
              <button
                key={methodId}
                type="button"
                onClick={() => {
                  setAcquisition(methodId);
                  setPage(1);
                }}
                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border transition ${
                  active
                    ? methodId === 'unreleased'
                      ? 'border-[#67E8F9]/80 bg-[#0D2B36] text-[#7CEEFF]'
                      : 'border-[#F6E27A]/80 bg-[#32260B] text-[#F6E27A]'
                    : 'border-white/10 bg-[#14151B] text-[#B8B2A4] hover:border-[#D4AF37]/40 hover:text-[#F8F5EC]'
                }`}
              >
                <AcquisitionIcon id={methodId} className="w-3 h-3" />
                <span>{meta?.shortLabel || methodId}</span>
                <span className="font-mono text-[10px] opacity-75 tabular-nums">
                  {count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>

        {/* Dedicated Banners Swatch Bar */}
        {category === 'banners' && bannerColors.length > 0 && (
          <div className="gold-surface rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flag className="w-4 h-4 text-[#E5C158]" />
                <span className="text-xs font-semibold uppercase tracking-wider text-[#E5C158]">
                  HomebaseBannerColor Swatch Studio
                </span>
                <span className="text-[11px] text-[#9A9589]">
                  Active: <strong className="text-[#F8F5EC] font-mono">{activeBannerIcon}</strong> · {activeColor.name} ({activeColor.hex})
                </span>
              </div>
              <button
                type="button"
                disabled={savingBanner}
                onClick={() => void handleSaveBanner(activeBannerIcon, activeColor.id)}
                className="gold-btn h-8 px-3 rounded-lg text-[11px] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
              >
                <Check className="w-3.5 h-3.5" />
                Save Swatch to Profile
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {bannerColors.map((col) => {
                const selected = col.id === activeColor.id;
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => setPreviewColorId(col.id)}
                    title={`${col.name} (${col.id}) — ${col.hex}`}
                    className={`group h-8 px-2.5 rounded-lg border inline-flex items-center gap-2 text-[11px] cursor-pointer transition ${
                      selected
                        ? 'border-[#F6E27A] bg-[#241E0F] text-[#F6E27A]'
                        : 'border-white/10 bg-[#0D0E12] text-[#B8B2A4] hover:border-[#D4AF37]/45'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-sm border border-white/25 shrink-0"
                      style={{
                        background: `linear-gradient(135deg, ${col.hex} 0%, ${col.secondaryHex} 100%)`,
                      }}
                    />
                    <span className="truncate max-w-[110px]">{col.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Toast Feedback */}
        {toast && (
          <div className="gold-surface rounded-xl px-4 py-2.5 border-[#F6E27A]/50 bg-[#241D0C]/90 text-xs text-[#F6E27A] flex items-center justify-between gap-2">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast(null)} className="cursor-pointer opacity-75 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Error State */}
        {error && (
          <div className="rounded-xl border border-red-400/40 bg-red-950/40 p-4 text-xs text-red-200 flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Results Meta */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A9A293]">
          <span className="tabular-nums">
            Showing <strong className="text-[#F8F5EC]">{data?.items.length ?? 0}</strong> of{' '}
            <strong className="text-[#E5C158]">{(data?.totalFiltered ?? 0).toLocaleString()}</strong> matching items
            {search ? ` for "${search}"` : ''}
          </span>
          <span className="font-mono text-[11px] tabular-nums">
            Page {data?.page ?? 1} / {data?.totalPages ?? 1}
          </span>
        </div>

        {/* Grid / List Body */}
        {loading && !data ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="gold-card p-3 space-y-2.5 animate-pulse">
                <div className="w-full aspect-square rounded-xl bg-white/[0.05]" />
                <div className="h-3.5 w-3/4 rounded bg-white/[0.07]" />
                <div className="h-5 w-2/3 rounded bg-white/[0.05]" />
              </div>
            ))}
          </div>
        ) : data && data.items.length === 0 ? (
          <div className="gold-surface rounded-2xl p-10 text-center space-y-2">
            <Crown className="w-8 h-8 text-[#D4AF37]/60 mx-auto" />
            <div className="text-sm font-semibold text-[#F8F5EC]">No matching cosmetics or banners</div>
            <p className="text-xs text-[#9A9589]">
              Try clearing your search or enabling Unreleased In-Files assets to view datamined entries.
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5">
            {data?.items.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const isBannerActive =
                (item.category === 'Banners' || item.backendType === 'BannerToken') &&
                item.id.toLowerCase() === activeBannerIcon.toLowerCase();
              return (
                <button
                  key={`${item.templateId}-${item.id}`}
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  title={`${item.name} — ${item.templateId}`}
                  className={`gold-card p-3 text-left flex flex-col gap-2.5 cursor-pointer ${
                    isSelected || isBannerActive ? 'gold-card-selected' : ''
                  }`}
                >
                  <div className="relative">
                    <CosmeticThumb
                      item={item}
                      bannerBgHex={activeColor.hex}
                      bannerSecondaryHex={activeColor.secondaryHex}
                    />
                    {item.totalVariants > 1 && (
                      <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-[#0A0A0D]/85 border border-[#E5C158]/45 text-[10px] font-semibold text-[#F6E27A] tabular-nums">
                        ✦ {item.unlockedVariants}/{item.totalVariants}
                      </span>
                    )}
                    {isBannerActive && (
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-[#D4AF37] text-[#100E08] text-[9px] font-bold uppercase tracking-wider">
                        Equipped
                      </span>
                    )}
                    {item.isFavorite && (
                      <span className="absolute top-1.5 left-1.5 w-5 h-5 rounded-md bg-[#0A0A0D]/80 border border-[#F6E27A]/40 flex items-center justify-center">
                        <Heart className="w-3 h-3 text-[#F6E27A] fill-[#F6E27A]" />
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5 min-w-0">
                    <div className="text-[13px] font-semibold text-[#F8F5EC] leading-snug truncate">
                      {item.name}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${getBadgeStyle(item.acquisition)}`}
                    >
                      <AcquisitionIcon id={item.acquisition.id} className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{item.acquisition.shortLabel}</span>
                    </span>
                    <div className="flex items-center justify-between gap-1 text-[10px] text-[#8A8478]">
                      <span className="truncate font-mono">{item.acquisition.seasonLabel}</span>
                      {item.acquisition.priceVbucks ? (
                        <span className="text-[#E5C158] font-mono tabular-nums shrink-0">
                          {item.acquisition.priceVbucks.toLocaleString()} VB
                        </span>
                      ) : item.sourceStatus === 'UNRELEASED_IN_FILES' ? (
                        <span className="text-[#7CEEFF] font-mono shrink-0">FILE</span>
                      ) : (
                        <span className="shrink-0">{item.category}</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {data?.items.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              return (
                <button
                  key={`${item.templateId}-${item.id}`}
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  className={`gold-card w-full p-2.5 flex items-center gap-3.5 text-left cursor-pointer ${
                    isSelected ? 'gold-card-selected' : ''
                  }`}
                >
                  <CosmeticThumb
                    item={item}
                    bannerBgHex={activeColor.hex}
                    bannerSecondaryHex={activeColor.secondaryHex}
                    size="sm"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#F8F5EC] truncate">
                        {item.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getBadgeStyle(item.acquisition)}`}
                      >
                        <AcquisitionIcon id={item.acquisition.id} className="w-2.5 h-2.5 shrink-0" />
                        <span>{item.acquisition.label}</span>
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#9A9589]">
                      <span className="font-mono truncate max-w-[260px]">{item.templateId}</span>
                      <span>{item.acquisition.detail}</span>
                    </div>
                  </div>
                  <div className="hidden sm:flex flex-col items-end gap-1 shrink-0 text-[11px] font-mono tabular-nums">
                    {item.totalVariants > 1 && (
                      <span className="text-[#F6E27A]">✦ {item.unlockedVariants}/{item.totalVariants} Styles</span>
                    )}
                    <span className="text-[#8A8478]">{item.profileSource}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {data && data.totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="gold-btn-ghost h-8 px-3 rounded-lg text-xs inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <span className="px-3 text-xs font-mono text-[#E5C158] tabular-nums">
              {page} / {data.totalPages}
            </span>
            <button
              type="button"
              disabled={page >= data.totalPages || loading}
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              className="gold-btn-ghost h-8 px-3 rounded-lg text-xs inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Item Detail Drawer */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex justify-end"
          onClick={() => setSelectedItem(null)}
        >
          <aside
            className="gold-drawer w-full max-w-md h-full overflow-y-auto p-6 space-y-5 apple-fade-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E5C158]">
                  {selectedItem.category}
                </div>
                <h3 className="gold-display text-xl font-bold text-[#F8F5EC] mt-0.5">
                  {selectedItem.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="w-8 h-8 rounded-lg border border-[#D4AF37]/30 bg-[#181A22] text-[#D6CEBA] hover:text-[#F8F5EC] flex items-center justify-center cursor-pointer"
                aria-label="Close detail drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <CosmeticThumb
                item={selectedItem}
                bannerBgHex={activeColor.hex}
                bannerSecondaryHex={activeColor.secondaryHex}
                size="lg"
              />
              <div className="space-y-2 min-w-0">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${getBadgeStyle(selectedItem.acquisition)}`}
                >
                  <AcquisitionIcon id={selectedItem.acquisition.id} className="w-3.5 h-3.5 shrink-0" />
                  <span>{selectedItem.acquisition.label}</span>
                </span>
                <div className="text-xs text-[#C8C1B2]">{selectedItem.acquisition.detail}</div>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-[#1C1E26] border border-[#D4AF37]/25 text-[#E5C158]">
                    {selectedItem.sourceStatus}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#1C1E26] border border-white/10 text-[#C8C1B2]">
                    {selectedItem.profileSource}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={actionBusy || savingBanner}
                onClick={() => void handleEquipItem(selectedItem)}
                className="gold-btn flex-1 h-9 rounded-xl text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {selectedItem.category === 'Banners' ? <Flag className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                {selectedItem.category === 'Banners' ? 'Equip Banner + Swatch' : 'Equip in Locker'}
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleToggleFavorite(selectedItem)}
                className="gold-btn-ghost h-9 px-3.5 rounded-xl text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Heart
                  className={`w-3.5 h-3.5 ${selectedItem.isFavorite ? 'fill-[#F6E27A] text-[#F6E27A]' : ''}`}
                />
                {selectedItem.isFavorite ? 'Saved' : 'Favorite'}
              </button>
            </div>

            <div className="gold-surface rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#9A9589]">Template ID</span>
                <span className="font-mono text-[#F8F5EC] break-all text-right">
                  {selectedItem.templateId}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#9A9589]">Season</span>
                <span className="text-[#F8F5EC]">{selectedItem.acquisition.seasonLabel}</span>
              </div>
              {selectedItem.acquisition.priceVbucks ? (
                <div className="flex justify-between gap-2">
                  <span className="text-[#9A9589]">Shop Price</span>
                  <span className="font-mono text-[#E5C158] tabular-nums">
                    {selectedItem.acquisition.priceVbucks.toLocaleString()} V-Bucks
                  </span>
                </div>
              ) : null}
              {selectedItem.lastShopDate && (
                <div className="flex justify-between gap-2">
                  <span className="text-[#9A9589]">Last Seen</span>
                  <span className="font-mono text-[#F8F5EC]">
                    {selectedItem.lastShopDate.slice(0, 10)}
                    {selectedItem.acquisition.daysSinceLastShop !== null
                      ? ` (${selectedItem.acquisition.daysSinceLastShop}d ago)`
                      : ''}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-[#9A9589]">Styles Unlocked</span>
                <span className="font-mono text-[#F6E27A] tabular-nums">
                  {selectedItem.unlockedVariants} / {selectedItem.totalVariants}
                </span>
              </div>
            </div>

            {selectedItem.variants.length > 0 && (
              <div className="gold-surface rounded-xl p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#E5C158]">
                  Unlocked Variant Channels
                </div>
                {selectedItem.variants.map((ch) => (
                  <div key={ch.channel} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#F8F5EC]">{ch.channel}</span>
                      <span className="font-mono text-[#9A9589]">Active: {ch.active}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {ch.owned.map((tag) => (
                        <span
                          key={tag}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                            tag === ch.active
                              ? 'border-[#F6E27A]/60 bg-[#2C230C] text-[#F6E27A]'
                              : 'border-white/10 bg-[#0D0E12] text-[#B8B2A4]'
                          }`}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedItem.variantTokens.length > 0 && (
              <div className="gold-surface rounded-xl p-3.5 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#E5C158]">
                  Granted CosmeticVariantTokens
                </div>
                <div className="flex flex-col gap-1">
                  {selectedItem.variantTokens.map((tok) => (
                    <span
                      key={tok}
                      className="px-2.5 py-1 rounded-md bg-[#0D0E12] border border-[#D4AF37]/25 font-mono text-[11px] text-[#E8D284] break-all"
                    >
                      {tok}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
