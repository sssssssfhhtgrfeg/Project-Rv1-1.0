import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Shield } from 'lucide-react';
import { StwMaxArmoryPanel } from './StwMaxArmoryPanel';
import { AppleCheckerView } from './AppleCheckerView';
import {
  AppleCategoryPills,
  AppleDetailSheet,
  AppleItemCard,
  AppleSegmentedControl,
  rarityDotHex,
} from './AppleUiPrimitives';

interface StwMission {
  zone: string;
  missionName: string;
  powerLevel: number;
  vbucksReward: number;
}

interface StwExclusiveItem {
  id: string;
  templateId: string;
  weaponId?: string;
  name: string;
  category: string;
  rarity: string;
  editionOrSource: string;
  targetProfile: string;
  pngUrl?: string;
}

interface StwHubPanelProps {
  stwPowerLevel?: number;
  stwTwinePeaksUnlocked?: boolean;
  stwMissions: StwMission[];
  onRefreshVault?: () => Promise<void> | void;
}

type StwTab = 'overview' | 'inventory' | 'checker' | 'missions';

const BUNDLES: Array<{ id: string; label: string; desc: string }> = [
  { id: 'founders_ultimate', label: "Founder's Ultimate", desc: 'Nocturno, Limited weapon sets, Defenders & bonuses' },
  { id: 'founders_limited', label: "Founder's Limited", desc: 'Drumroll, Deconstructor, Quickshot, Masamune & Revolt' },
  { id: 'storm_king_mythics', label: 'Storm King Mythics', desc: 'All 5 mythic schematics including Wrath & Ravager' },
  { id: 'platform_ps_xbox', label: 'Platform Packs', desc: 'PlayStation, Xbox, Twitch Prime & promo heroes' },
  { id: 'starter_packs_all', label: 'Starter Packs', desc: 'Metal Team Leader through Vinderman 2.0' },
  { id: 'battle_breakers', label: 'Battle Breakers', desc: 'Razor, Kurohomura & Arcade Banner' },
  { id: 'birthday_heroes', label: 'Birthday Brigade', desc: 'Ramirez, Jonesy, Penny & event rewards' },
];

const EXCLUSIVE_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Types' },
  { id: 'founders', label: "Founder's" },
  { id: 'event_mythics', label: 'Mythics' },
  { id: 'platform_promo', label: 'Platform' },
  { id: 'starter_packs', label: 'Starter Packs' },
  { id: 'cross_mode_br', label: 'Cross-Mode' },
];

export function StwHubPanel({
  stwPowerLevel = 145,
  stwTwinePeaksUnlocked = true,
  stwMissions,
  onRefreshVault,
}: StwHubPanelProps) {
  const [tab, setTab] = useState<StwTab>('overview');
  const [exclusiveCategory, setExclusiveCategory] = useState('all');
  const [items, setItems] = useState<StwExclusiveItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [grantingBundle, setGrantingBundle] = useState<string | null>(null);
  const [bundleNotice, setBundleNotice] = useState<string | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [selectedExclusive, setSelectedExclusive] = useState<StwExclusiveItem | null>(null);
  const [selectedMission, setSelectedMission] = useState<StwMission | null>(null);

  useEffect(() => {
    let active = true;
    const loadExclusives = async () => {
      setLoadingItems(true);
      try {
        const query = exclusiveCategory === 'all' ? '' : `?category=${encodeURIComponent(exclusiveCategory)}`;
        const res = await fetch(`/api/stw/exclusives/list${query}`);
        const data = (await res.json()) as { ok?: boolean; items?: StwExclusiveItem[] };
        if (active && data.ok && Array.isArray(data.items)) {
          setItems(data.items);
        }
      } catch {
        // Keep previous list on transient error
      } finally {
        if (active) setLoadingItems(false);
      }
    };
    void loadExclusives();
    return () => {
      active = false;
    };
  }, [exclusiveCategory]);

  const handleGrantBundle = async (bundleId: string) => {
    setGrantingBundle(bundleId);
    setBundleNotice(null);
    setBundleError(null);
    try {
      const res = await fetch('/api/stw/exclusives/grant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle: bundleId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        grantedCount?: number;
        skippedDuplicates?: number;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not add bundle.');
      }
      setBundleNotice(
        `Added ${data.grantedCount ?? 0} new item(s) to your Armory.`,
      );
      await onRefreshVault?.();
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : 'Bundle could not be added.');
    } finally {
      setGrantingBundle(null);
    }
  };

  const [busyQuickStw, setBusyQuickStw] = useState(false);

  const handleUnlockAllPlusStw = async () => {
    setBusyQuickStw(true);
    setBundleNotice(null);
    setBundleError(null);
    try {
      const res = await fetch('/api/vault/unlock-all-stw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        stwCounts?: { schematics?: number; heroes?: number; survivors?: number };
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to enable Unlock All + STW.');
      }
      setBundleNotice(
        `Unlock All + STW applied: ${data.stwCounts?.schematics ?? 0} schematics, ${data.stwCounts?.heroes ?? 0} heroes, ${data.stwCounts?.survivors ?? 0} survivors (1 of each).`,
      );
      await onRefreshVault?.();
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : 'Failed to enable Unlock All + STW.');
    } finally {
      setBusyQuickStw(false);
    }
  };

  const zoneSummary = useMemo(() => {
    const zones = new Map<string, number>();
    for (const m of stwMissions) {
      zones.set(m.zone, (zones.get(m.zone) || 0) + 1);
    }
    return Array.from(zones.entries());
  }, [stwMissions]);

  return (
    <section className="space-y-4 apple-fade-enter">
      {/* Clean Apple Summary Header */}
      <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 shadow-[0_2px_12px_rgba(0,0,0,0.24)] flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] text-[#F5F5F7]">
            Command Hub
          </h1>
          <p className="mt-0.5 text-[13px] text-[#8E8E93] tabular-nums">
            Full Armory (1 of Each) · PL {stwPowerLevel} · {stwTwinePeaksUnlocked ? 'Twine Peaks Unlocked' : 'Campaign'}
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={busyQuickStw}
            onClick={() => void handleUnlockAllPlusStw()}
            className="h-9 px-3.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-[13px] font-semibold text-white transition cursor-pointer whitespace-nowrap"
          >
            {busyQuickStw ? 'Applying…' : 'Unlock All + STW'}
          </button>
          <div className="w-10 h-10 rounded-xl bg-[#2C2C2E] flex items-center justify-center text-[#F5F5F7] shrink-0">
            <Shield className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Sleek iOS Segmented Control */}
      <AppleSegmentedControl<StwTab>
        value={tab}
        onChange={setTab}
        options={[
          { id: 'overview', label: 'Overview' },
          { id: 'inventory', label: 'Inventory' },
          { id: 'checker', label: 'Checker' },
          { id: 'missions', label: 'Missions' },
        ]}
      />

      {/* OVERVIEW — Bento Summary + Bundles */}
      {tab === 'overview' ? (
        <div className="space-y-4 apple-fade-enter">
          <AppleCheckerView scope="stw" hideHeaderStats refreshKey={`${stwPowerLevel}-${bundleNotice || ''}`} />

          {/* Clean Exclusive Bundle Cards */}
          <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-[0_2px_12px_rgba(0,0,0,0.24)]">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
                  Exclusives &amp; Collections
                </h2>
                <p className="text-[13px] text-[#8E8E93]">
                  Add official Founder&apos;s, Mythic, and Starter Pack collections.
                </p>
              </div>
              <span className="text-[12px] text-[#8E8E93] tabular-nums shrink-0">
                {items.length} items
              </span>
            </div>

            {bundleNotice ? (
              <div className="rounded-xl bg-[#30D158]/15 border border-[#30D158]/30 px-3.5 py-2.5 text-[13px] text-[#30D158]">
                {bundleNotice}
              </div>
            ) : null}
            {bundleError ? (
              <div className="rounded-xl bg-[#FF453A]/15 border border-[#FF453A]/30 px-3.5 py-2.5 text-[13px] text-[#FF453A]">
                {bundleError}
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {BUNDLES.map((b) => (
                <div
                  key={b.id}
                  className="rounded-2xl bg-[#2C2C2E]/60 border border-white/[0.06] p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-[14px] font-semibold text-[#F5F5F7]">{b.label}</div>
                    <div className="mt-1 text-[12px] leading-relaxed text-[#8E8E93]">{b.desc}</div>
                  </div>
                  <button
                    type="button"
                    disabled={grantingBundle !== null}
                    onClick={() => void handleGrantBundle(b.id)}
                    className="h-9 px-3.5 rounded-xl bg-[#3A3A3C] hover:bg-[#48484A] disabled:opacity-50 text-[13px] font-medium text-[#F5F5F7] transition-colors cursor-pointer"
                  >
                    {grantingBundle === b.id ? 'Adding…' : 'Add Collection'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* INVENTORY — Max Armory Controls + Exclusives Grid */}
      {tab === 'inventory' ? (
        <div className="space-y-4 apple-fade-enter">
          <StwMaxArmoryPanel />

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
                Special Editions
              </h2>
              <span className="text-[12px] tabular-nums text-[#8E8E93]">
                {items.length.toLocaleString()} items
              </span>
            </div>

            <AppleCategoryPills
              items={EXCLUSIVE_CATEGORIES}
              activeId={exclusiveCategory}
              onSelect={setExclusiveCategory}
            />

            {loadingItems ? (
              <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div key={i} className="aspect-[3/4] rounded-xl bg-[#1C1C1E] animate-pulse" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {items.map((item) => (
                  <AppleItemCard
                    key={item.id}
                    name={item.name}
                    subtitle={item.editionOrSource}
                    rarity={item.rarity}
                    iconUrl={item.pngUrl}
                    iconFallback={
                      item.category.includes('hero')
                        ? 'shield'
                        : item.category.includes('weapon')
                          ? 'zap'
                          : 'crown'
                    }
                    onClick={() => setSelectedExclusive(item)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* CHECKER — Full 9-Category STW Checker */}
      {tab === 'checker' ? (
        <AppleCheckerView scope="stw" />
      ) : null}

      {/* MISSIONS — Clean Grouped iOS List */}
      {tab === 'missions' ? (
        <div className="space-y-4 apple-fade-enter">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {zoneSummary.map(([zone, count]) => (
              <div
                key={zone}
                className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4"
              >
                <div className="text-[12px] text-[#8E8E93] truncate">{zone}</div>
                <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#F5F5F7]">
                  {count}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] overflow-hidden divide-y divide-white/[0.07]">
            {stwMissions.map((m) => (
              <button
                key={m.missionName}
                type="button"
                onClick={() => setSelectedMission(m)}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#232326] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#F5F5F7] truncate">
                    {m.missionName}
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#8E8E93] tabular-nums">
                    {m.zone} · PL {m.powerLevel}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[13px] font-medium tabular-nums text-[#30D158]">
                    +{m.vbucksReward} V-Bucks
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#636366]" />
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Exclusive Item Slide-Up Detail Sheet */}
      <AppleDetailSheet
        open={Boolean(selectedExclusive)}
        onClose={() => setSelectedExclusive(null)}
        title={selectedExclusive?.name || ''}
        subtitle={selectedExclusive?.editionOrSource}
        rarity={selectedExclusive?.rarity || 'legendary'}
        iconUrl={selectedExclusive?.pngUrl}
        iconFallback="shield"
        rows={
          selectedExclusive
            ? [
                {
                  label: 'Rarity',
                  value: selectedExclusive.rarity.charAt(0).toUpperCase() + selectedExclusive.rarity.slice(1),
                  dotColor: rarityDotHex(selectedExclusive.rarity),
                },
                { label: 'Category', value: selectedExclusive.category },
                { label: 'Source', value: selectedExclusive.editionOrSource },
                { label: 'Profile', value: selectedExclusive.targetProfile },
                { label: 'Template ID', value: selectedExclusive.templateId, mono: true },
              ]
            : []
        }
        copyJsonPayload={selectedExclusive || undefined}
      />

      {/* Mission Slide-Up Detail Sheet */}
      <AppleDetailSheet
        open={Boolean(selectedMission)}
        onClose={() => setSelectedMission(null)}
        title={selectedMission?.missionName || ''}
        subtitle={selectedMission ? `${selectedMission.zone} · PL ${selectedMission.powerLevel}` : undefined}
        rarity="rare"
        iconFallback="grid"
        rows={
          selectedMission
            ? [
                { label: 'Zone', value: selectedMission.zone },
                { label: 'Power Level', value: `PL ${selectedMission.powerLevel}` },
                { label: 'Reward', value: `+${selectedMission.vbucksReward} V-Bucks` },
              ]
            : []
        }
      />
    </section>
  );
}
