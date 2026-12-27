import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Blocks,
  Car,
  Check,
  Copy,
  Crosshair,
  Crown,
  Disc,
  Flag,
  Footprints,
  Gamepad2,
  Grid2x2,
  Guitar,
  Heart,
  Image as ImageIcon,
  Layers,
  Music,
  Package,
  Palette,
  Pickaxe,
  Search,
  Shield,
  Shirt,
  Smile,
  Sparkles,
  Sword,
  Users,
  Wind,
  X,
  Zap,
} from 'lucide-react';

export function rarityDotHex(rarity: string): string {
  switch ((rarity || '').toLowerCase()) {
    case 'mythic':
      return '#FFD60A';
    case 'legendary':
      return '#FF9F0A';
    case 'epic':
      return '#BF5AF2';
    case 'rare':
      return '#0A84FF';
    case 'uncommon':
      return '#30D158';
    case 'icon':
      return '#64D2FF';
    case 'marvel':
      return '#FF453A';
    case 'gaming':
      return '#5E5CE6';
    default:
      return '#8E8E93';
  }
}

export function CategoryIcon({ name, className = 'w-4 h-4' }: { name: string; className?: string }) {
  switch (name) {
    case 'shirt':
      return <Shirt className={className} />;
    case 'backpack':
      return <Package className={className} />;
    case 'pickaxe':
      return <Pickaxe className={className} />;
    case 'wind':
      return <Wind className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'smile':
      return <Smile className={className} />;
    case 'spray':
      return <Palette className={className} />;
    case 'heart':
      return <Heart className={className} />;
    case 'gamepad':
      return <Gamepad2 className={className} />;
    case 'palette':
      return <Palette className={className} />;
    case 'music':
      return <Music className={className} />;
    case 'image':
      return <ImageIcon className={className} />;
    case 'footprints':
      return <Footprints className={className} />;
    case 'disc':
      return <Disc className={className} />;
    case 'guitar':
      return <Guitar className={className} />;
    case 'car':
      return <Car className={className} />;
    case 'blocks':
      return <Blocks className={className} />;
    case 'flag':
      return <Flag className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'crown':
      return <Crown className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'crosshair':
      return <Crosshair className={className} />;
    case 'zap':
      return <Zap className={className} />;
    case 'sword':
      return <Sword className={className} />;
    case 'grid':
      return <Grid2x2 className={className} />;
    case 'package':
      return <Package className={className} />;
    case 'archive':
      return <Archive className={className} />;
    default:
      return <Layers className={className} />;
  }
}

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
}

export function AppleSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  fullWidth = true,
  size = 'md',
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  fullWidth?: boolean;
  size?: 'sm' | 'md';
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const count = Math.max(1, options.length);
  const padClass = size === 'sm' ? 'h-8 text-[12px]' : 'h-9 text-[13px]';

  return (
    <div
      role="tablist"
      className={`relative grid items-center rounded-[10px] bg-[#1C1C1E] border border-white/[0.08] p-[3px] ${
        fullWidth ? 'w-full' : 'inline-grid'
      }`}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
    >
      <div
        aria-hidden="true"
        className="absolute top-[3px] bottom-[3px] rounded-[7px] bg-[#2C2C2E] shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)]"
        style={{
          width: `calc((100% - 6px) / ${count})`,
          left: '3px',
          transform: `translateX(${activeIdx * 100}%)`,
        }}
      />
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 flex items-center justify-center rounded-[7px] px-2.5 font-medium whitespace-nowrap truncate transition-colors duration-200 cursor-pointer ${padClass} ${
              active ? 'text-[#F5F5F7]' : 'text-[#8E8E93] hover:text-[#F5F5F7]/80'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface CategoryPillItem {
  id: string;
  label: string;
  count?: number;
}

export function AppleCategoryPills({
  items,
  activeId,
  onSelect,
}: {
  items: CategoryPillItem[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-all duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] cursor-pointer border ${
              active
                ? 'bg-[#F5F5F7] text-[#0B0B0D] border-[#F5F5F7]'
                : 'bg-[#1C1C1E] text-[#E5E5EA] border-white/[0.08] hover:bg-[#2C2C2E]'
            }`}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' ? (
              <span
                className={`tabular-nums text-[12px] ${
                  active ? 'text-[#0B0B0D]/65' : 'text-[#8E8E93]'
                }`}
              >
                {item.count.toLocaleString()}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function AppleBentoCategoryCard({
  icon,
  title,
  owned,
  total,
  percent,
  accentColor = '#0A84FF',
  thumbnails = [],
  onClick,
}: {
  icon: string;
  title: string;
  owned: number;
  total: number;
  percent: number;
  accentColor?: string;
  thumbnails?: Array<{ id: string; name: string; icon_url: string | null; rarity: string }>;
  onClick: () => void;
}) {
  const safePct = Math.max(0, Math.min(100, percent));
  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-full text-left rounded-2xl bg-[#1C1C1E] border border-white/[0.08] hover:border-white/[0.16] hover:bg-[#232326] p-4 shadow-[0_2px_10px_rgba(0,0,0,0.22)] transition-all duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] cursor-pointer flex flex-col justify-between gap-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="w-8 h-8 rounded-[9px] bg-[#2C2C2E] flex items-center justify-center text-[#F5F5F7] shrink-0">
          <CategoryIcon name={icon} className="w-4 h-4" />
        </div>
        <span className="text-[12px] font-medium tabular-nums text-[#8E8E93]">
          {safePct.toFixed(0)}%
        </span>
      </div>

      <div className="min-w-0">
        <div className="text-[15px] font-semibold tracking-[-0.015em] text-[#F5F5F7] truncate">
          {title}
        </div>
        <div className="mt-0.5 text-[12px] tabular-nums text-[#8E8E93]">
          {owned.toLocaleString()} / {total.toLocaleString()}
        </div>
      </div>

      <div className="h-[4px] w-full rounded-full bg-[#2C2C2E] overflow-hidden">
        <div
          className="h-full rounded-full transition-transform duration-300 origin-left"
          style={{
            width: `${Math.max(safePct > 0 ? 3 : 0, safePct)}%`,
            backgroundColor: accentColor,
          }}
        />
      </div>

      {thumbnails.length > 0 ? (
        <div className="grid grid-cols-4 gap-1.5 pt-0.5">
          {thumbnails.slice(0, 4).map((t, idx) => (
            <div
              key={`${t.id}-${idx}`}
              className="aspect-square rounded-lg bg-[#2C2C2E]/70 flex items-center justify-center overflow-hidden p-1"
            >
              {t.icon_url ? (
                <img
                  src={t.icon_url}
                  alt={t.name}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : (
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: rarityDotHex(t.rarity) }}
                />
              )}
            </div>
          ))}
        </div>
      ) : null}
    </button>
  );
}

export function AppleItemCard({
  name,
  subtitle,
  rarity,
  iconUrl,
  iconFallback = 'layers',
  dimmed = false,
  isFavorite = false,
  isArchived = false,
  onClick,
}: {
  name: string;
  subtitle: string;
  rarity: string;
  iconUrl?: string | null;
  iconFallback?: string;
  dimmed?: boolean;
  isFavorite?: boolean;
  isArchived?: boolean;
  onClick: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconUrl]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group w-full text-left rounded-xl bg-[#1C1C1E] border border-white/[0.08] hover:border-white/[0.16] hover:bg-[#232326] p-2.5 transition-all duration-200 ease-[cubic-bezier(0.25,0.1,0.25,1)] cursor-pointer flex flex-col gap-2 ${
        dimmed || isArchived ? 'opacity-45 hover:opacity-80' : ''
      }`}
    >
      <div className="pr-pedestal relative aspect-square w-full rounded-lg flex items-center justify-center overflow-hidden p-1.5">
        {iconUrl && !imgFailed ? (
          <img
            src={iconUrl}
            alt={name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.04]"
          />
        ) : (
          <CategoryIcon name={iconFallback} className="w-7 h-7 text-[#8E8E93]/60" />
        )}
        {(isFavorite || isArchived) ? (
          <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
            {isFavorite ? (
              <span
                title="Favorited (Offline + Online)"
                className="w-5 h-5 rounded-full bg-black/65 backdrop-blur-sm flex items-center justify-center border border-white/[0.12]"
              >
                <Heart className="w-3 h-3 text-[#FF375F] fill-[#FF375F]" />
              </span>
            ) : null}
            {isArchived ? (
              <span
                title="Archived (Offline + Online)"
                className="w-5 h-5 rounded-full bg-black/65 backdrop-blur-sm flex items-center justify-center border border-white/[0.12]"
              >
                <Archive className="w-3 h-3 text-[#E5E5EA]" />
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="min-w-0 px-0.5">
        <div className="text-[13px] font-medium leading-tight text-[#F5F5F7] truncate">
          {name}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-none text-[#8E8E93] min-w-0">
          <span
            className="w-[6px] h-[6px] rounded-full shrink-0"
            style={{ backgroundColor: rarityDotHex(rarity) }}
          />
          <span className="truncate tabular-nums">{subtitle}</span>
        </div>
      </div>
    </button>
  );
}

export interface DetailRow {
  label: string;
  value: string;
  mono?: boolean;
  dotColor?: string;
}

export function AppleDetailSheet({
  open,
  onClose,
  title,
  subtitle,
  rarity,
  iconUrl,
  iconFallback = 'layers',
  rows,
  extraSection,
  primaryActionLabel,
  onPrimaryAction,
  isFavorite,
  isArchived,
  onToggleFavorite,
  onToggleArchive,
  syncScopeLabel = 'Offline + Online',
  copyJsonPayload,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  rarity: string;
  iconUrl?: string | null;
  iconFallback?: string;
  rows: DetailRow[];
  extraSection?: React.ReactNode;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
  isFavorite?: boolean;
  isArchived?: boolean;
  onToggleFavorite?: () => void;
  onToggleArchive?: () => void;
  syncScopeLabel?: string;
  copyJsonPayload?: unknown;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(copyJsonPayload, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-6">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="apple-sheet-enter relative z-10 w-full sm:max-w-[440px] max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden"
      >
        {/* Drag Handle */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0 sm:hidden">
          <div className="w-9 h-[4px] rounded-full bg-white/25" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-center justify-between px-5 pt-3 pb-2 shrink-0">
          <span className="text-[12px] font-medium text-[#8E8E93]">Item Details</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="w-8 h-8 rounded-full bg-[#2C2C2E] hover:bg-[#3A3A3C] flex items-center justify-center text-[#F5F5F7] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto px-5 pb-6 space-y-5">
          <div className="flex flex-col items-center text-center pt-1">
            <div className="pr-pedestal w-32 h-32 rounded-2xl flex items-center justify-center p-3">
              {iconUrl ? (
                <img
                  src={iconUrl}
                  alt={title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain drop-shadow-lg"
                />
              ) : (
                <CategoryIcon name={iconFallback} className="w-12 h-12 text-[#8E8E93]/70" />
              )}
            </div>
            <h3 className="mt-3 text-[20px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
              {title}
            </h3>
            {subtitle ? (
              <div className="mt-1 flex items-center gap-1.5 text-[13px] text-[#8E8E93]">
                <span
                  className="w-[7px] h-[7px] rounded-full"
                  style={{ backgroundColor: rarityDotHex(rarity) }}
                />
                <span>{subtitle}</span>
              </div>
            ) : null}
          </div>

          {/* Apple Settings-style Inset Grouped Rows */}
          <div className="rounded-2xl bg-[#2C2C2E]/65 border border-white/[0.06] divide-y divide-white/[0.07] overflow-hidden">
            {rows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-4 px-4 py-3 text-[13px]"
              >
                <span className="text-[#8E8E93] shrink-0">{row.label}</span>
                <span
                  className={`text-right text-[#F5F5F7] font-medium truncate flex items-center justify-end gap-1.5 ${
                    row.mono ? 'font-mono text-[12px]' : 'tabular-nums'
                  }`}
                >
                  {row.dotColor ? (
                    <span
                      className="w-[6px] h-[6px] rounded-full shrink-0"
                      style={{ backgroundColor: row.dotColor }}
                    />
                  ) : null}
                  <span className="truncate">{row.value}</span>
                </span>
              </div>
            ))}
          </div>

          {extraSection}

          {(onToggleFavorite || onToggleArchive) ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1 text-[11px] text-[#8E8E93]">
                <span>Locker Organization</span>
                <span>Synced: {syncScopeLabel}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {onToggleFavorite ? (
                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    className={`h-10 rounded-xl border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      isFavorite
                        ? 'bg-[#FF375F]/15 border-[#FF375F]/40 text-[#FF375F]'
                        : 'bg-[#2C2C2E] border-white/[0.06] hover:bg-[#3A3A3C] text-[#F5F5F7]'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFavorite ? 'fill-[#FF375F]' : ''}`} />
                    {isFavorite ? 'Favorited' : 'Favorite'}
                  </button>
                ) : null}
                {onToggleArchive ? (
                  <button
                    type="button"
                    onClick={onToggleArchive}
                    className={`h-10 rounded-xl border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      isArchived
                        ? 'bg-[#0A84FF]/15 border-[#0A84FF]/40 text-[#0A84FF]'
                        : 'bg-[#2C2C2E] border-white/[0.06] hover:bg-[#3A3A3C] text-[#F5F5F7]'
                    }`}
                  >
                    <Archive className="w-4 h-4" />
                    {isArchived ? 'Archived' : 'Archive'}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-2.5 pt-1">
            {onPrimaryAction && primaryActionLabel ? (
              <button
                type="button"
                onClick={onPrimaryAction}
                className="flex-1 h-11 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] text-[14px] font-semibold text-white transition-colors cursor-pointer"
              >
                {primaryActionLabel}
              </button>
            ) : null}
            {copyJsonPayload !== undefined ? (
              <button
                type="button"
                onClick={() => void handleCopy()}
                className={`${
                  onPrimaryAction ? 'px-4' : 'flex-1'
                } h-11 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[13px] font-medium text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer`}
              >
                {copied ? <Check className="w-4 h-4 text-[#30D158]" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface SpotlightAction {
  id: string;
  label: string;
  group: string;
  subtitle?: string;
  onSelect: () => void;
}

export function AppleSpotlightModal({
  open,
  onClose,
  actions,
  placeholder = 'Search sections, items, or categories…',
}: {
  open: boolean;
  onClose: () => void;
  actions: SpotlightAction[];
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.slice(0, 14);
    return actions
      .filter(
        (a) =>
          a.label.toLowerCase().includes(q) ||
          a.group.toLowerCase().includes(q) ||
          (a.subtitle || '').toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [actions, query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center pt-[12vh] px-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Search"
        className="apple-fade-enter relative z-10 w-full max-w-[560px] rounded-2xl bg-[#1C1C1E]/95 backdrop-blur-xl border border-white/[0.12] shadow-[0_28px_80px_rgba(0,0,0,0.7)] overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 h-13 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-[#8E8E93] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="flex-1 bg-transparent text-[15px] text-[#F5F5F7] placeholder-[#8E8E93] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-[12px] text-[#8E8E93] hover:text-[#F5F5F7] px-2 py-1 rounded-md bg-[#2C2C2E] cursor-pointer"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[#8E8E93]">
              No matching sections or categories.
            </div>
          ) : (
            filtered.map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={() => {
                  action.onSelect();
                  onClose();
                }}
                className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-[#2C2C2E] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#F5F5F7] truncate">
                    {action.label}
                  </div>
                  {action.subtitle ? (
                    <div className="text-[12px] text-[#8E8E93] truncate">{action.subtitle}</div>
                  ) : null}
                </div>
                <span className="text-[11px] font-medium text-[#8E8E93] shrink-0">
                  {action.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
