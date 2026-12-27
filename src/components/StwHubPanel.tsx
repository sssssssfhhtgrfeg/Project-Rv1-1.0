import { useEffect, useState } from 'react';
import { Award, Package, Shield, Sparkles } from 'lucide-react';
import { StwMaxArmoryPanel } from './StwMaxArmoryPanel';
import { LockerCheckerPanel } from './LockerCheckerPanel';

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
}

interface StwHubPanelProps {
  stwPowerLevel?: number;
  stwTwinePeaksUnlocked?: boolean;
  stwMissions: StwMission[];
  onRefreshVault?: () => Promise<void> | void;
}

const BUNDLES: Array<{ id: string; label: string; desc: string }> = [
  { id: 'founders_ultimate', label: "Founder's Ultimate", desc: 'Nocturno, 4 Limited pairs, Defenders & BR grants' },
  { id: 'founders_limited', label: "Founder's Limited", desc: 'Drumroll, Deconstructor, Quickshot, Masamune & Revolt' },
  { id: 'storm_king_mythics', label: 'Storm King Mythics', desc: 'All 5 MSK schematics (Scourge, Wrath, Ravager, Fury, Onslaught)' },
  { id: 'platform_ps_xbox', label: 'Platform Exclusives', desc: 'PS+, Xbox, Twitch Prime & Promo heroes' },
  { id: 'starter_packs_all', label: 'All Starter Packs', desc: 'Metal Team Leader through Vinderman 2.0' },
  { id: 'battle_breakers', label: 'Battle Breakers', desc: 'Razor, Kurohomura & Arcade Banner' },
  { id: 'birthday_heroes', label: 'Birthday Brigade', desc: 'Ramirez, Jonesy, Penny & seasonal items' },
];

type StwSubSection = 'max' | 'armory' | 'exclusives' | 'missions';
const STW_SUBSECTIONS: StwSubSection[] = ['max', 'armory', 'exclusives', 'missions'];

function initialStwSubSection(): StwSubSection {
  try {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab && (STW_SUBSECTIONS as string[]).includes(tab)) return tab as StwSubSection;
  } catch {
    // Ignore URL restrictions
  }
  return 'max';
}

const CATEGORIES: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Verified' },
  { id: 'founders', label: "Founder's" },
  { id: 'event_mythics', label: 'Mythics & Events' },
  { id: 'platform_promo', label: 'Platform / Promo' },
  { id: 'starter_packs', label: 'Starter Packs' },
  { id: 'cross_mode_br', label: 'Cross-Mode BR' },
];

export function StwHubPanel({
  stwPowerLevel = 145,
  stwTwinePeaksUnlocked = true,
  stwMissions,
  onRefreshVault,
}: StwHubPanelProps) {
  const [subSection, setSubSection] = useState<StwSubSection>(initialStwSubSection);

  const selectSubSection = (next: StwSubSection) => {
    setSubSection(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', 'stw');
      url.searchParams.set('tab', next);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // Ignore history restrictions
    }
  };
  const [category, setCategory] = useState('all');
  const [items, setItems] = useState<StwExclusiveItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [grantingBundle, setGrantingBundle] = useState<string | null>(null);
  const [bundleNotice, setBundleNotice] = useState<string | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadExclusives = async () => {
      setLoadingItems(true);
      try {
        const query = category === 'all' ? '' : `?category=${encodeURIComponent(category)}`;
        const res = await fetch(`/api/stw/exclusives/list${query}`);
        const data = (await res.json()) as { ok?: boolean; items?: StwExclusiveItem[] };
        if (active && data.ok && Array.isArray(data.items)) {
          setItems(data.items);
        }
      } catch {
        // Keep current list on transient fetch errors
      } finally {
        if (active) setLoadingItems(false);
      }
    };
    void loadExclusives();
    return () => {
      active = false;
    };
  }, [category]);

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
        throw new Error(data.error || `Failed to grant bundle ${bundleId}.`);
      }
      setBundleNotice(
        `Granted ${bundleId}: ${data.grantedCount ?? 0} new item(s) added (${data.skippedDuplicates ?? 0} duplicates skipped).`,
      );
      await onRefreshVault?.();
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : 'Bundle grant failed.');
    } finally {
      setGrantingBundle(null);
    }
  };

  return (
    <section className="space-y-5">
      {/* Header Banner */}
      <div className="border border-amber-500/30 bg-zinc-950 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <Shield className="w-5 h-5 text-amber-400" />
            Save the World (STW) Command Hub
          </h2>
          <p className="text-xs text-zinc-400">
            Cross-era STW Max Inventory (<span className="font-mono text-zinc-200">Cert-CL-3532353 → v44.10+</span>), verified Founder&apos;s &amp; Mythic exclusives, deduplicated armory collage renderer (zero TBD, unreleased, or pink &quot;PH&quot; icons), and Stonewood–Twine Peaks missions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono shrink-0">
          <span className="px-2.5 py-1 rounded border border-amber-500/40 bg-amber-950/40 text-amber-300">
            PL {stwPowerLevel}
          </span>
          <span className="px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-950/40 text-emerald-300">
            {stwTwinePeaksUnlocked ? 'Twine Peaks Unlocked' : 'Progression'}
          </span>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3">
        {[
          { id: 'max', label: 'Max Inventory & Perks', icon: Sparkles },
          { id: 'armory', label: 'Armory Collage Checker', icon: Shield },
          { id: 'exclusives', label: 'Founders & Exclusives', icon: Award },
          { id: 'missions', label: 'Missions (Stonewood → Twine)', icon: Package },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectSubSection(tab.id as StwSubSection)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                active
                  ? 'bg-amber-400 text-black'
                  : 'border border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {subSection === 'max' ? <StwMaxArmoryPanel /> : null}

      {subSection === 'armory' ? <LockerCheckerPanel defaultMode="stw" hideStwMaxPanel /> : null}

      {subSection === 'exclusives' ? (
        <div className="space-y-4">
          <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-white">One-Click Verified Bundle Grants</h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Every bundle is filtered to official released retail items only — zero dev/test, TBD, or duplicate rows.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {BUNDLES.map((b) => (
                <div
                  key={b.id}
                  className="rounded-md border border-zinc-800 bg-black/50 p-3 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-semibold text-amber-300">{b.label}</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">{b.desc}</div>
                  </div>
                  <button
                    type="button"
                    disabled={grantingBundle !== null}
                    onClick={() => void handleGrantBundle(b.id)}
                    className="w-full px-3 py-1.5 rounded-md border border-amber-500/40 bg-amber-950/40 hover:bg-amber-900/50 disabled:opacity-50 text-[11px] font-semibold text-amber-200"
                  >
                    {grantingBundle === b.id ? 'Granting…' : `Grant ${b.label}`}
                  </button>
                </div>
              ))}
            </div>
            {bundleNotice ? (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
                {bundleNotice}
              </div>
            ) : null}
            {bundleError ? (
              <div className="rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
                {bundleError}
              </div>
            ) : null}
          </div>

          <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Verified Retail STW Exclusive Catalog ({items.length})</h3>
                <p className="text-xs text-zinc-400 mt-0.5">Filter official Founder&apos;s, Platform, Starter Pack, and Mythic items.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                      category === c.id
                        ? 'bg-white text-black'
                        : 'border border-zinc-800 bg-black text-zinc-400 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-zinc-950">
                  <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-400">
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 font-medium">Rarity</th>
                    <th className="py-2 pr-3 font-medium">Source</th>
                    <th className="py-2 pr-3 font-medium">Profile</th>
                    <th className="py-2 font-medium">Template ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70 text-xs">
                  {loadingItems ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-zinc-500">
                        Loading verified catalog…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-zinc-500">
                        No items found for this category.
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2 pr-3 text-white font-medium whitespace-nowrap">{item.name}</td>
                        <td className="py-2 pr-3 text-amber-300 capitalize whitespace-nowrap">{item.rarity}</td>
                        <td className="py-2 pr-3 text-zinc-300 whitespace-nowrap">{item.editionOrSource}</td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-zinc-400 whitespace-nowrap">{item.targetProfile}</td>
                        <td className="py-2 font-mono text-[11px] text-zinc-500 break-all">{item.templateId}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {subSection === 'missions' ? (
        <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Save the World Missions (PL {stwPowerLevel} • {stwTwinePeaksUnlocked ? 'Twine Peaks Unlocked' : 'Standard'})
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Stonewood through Twine Peaks PL 145 &amp; 144 schematics ready for solo offline or private LAN play.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-400">
                  <th className="py-2 pr-3 font-medium">Zone</th>
                  <th className="py-2 pr-3 font-medium">Mission</th>
                  <th className="py-2 pr-3 font-medium">Power</th>
                  <th className="py-2 font-medium text-right">Reward</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 text-xs">
                {stwMissions.map((m) => (
                  <tr key={m.missionName}>
                    <td className="py-2.5 pr-3 text-zinc-300 whitespace-nowrap">{m.zone}</td>
                    <td className="py-2.5 pr-3 text-white font-medium">{m.missionName}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-zinc-400">PL {m.powerLevel}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-zinc-200 whitespace-nowrap">
                      +{m.vbucksReward} V-Bucks
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
