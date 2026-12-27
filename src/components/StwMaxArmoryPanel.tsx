import { useEffect, useState } from 'react';
import { Download, Package, RotateCcw, Sparkles } from 'lucide-react';

type StwTierMode = 'auto_era_max' | 'pl_130' | 'pl_144';
type StwPerkMode = 'standard_godroll' | 'legacy_double_element' | 'modded_6x_godroll';
type DropPreset = 'all' | 'msk' | 'founders' | 'traps';

interface StwMaxCounts {
  schematics: number;
  heroes: number;
  survivors: number;
  defenders: number;
  gadgets: number;
  backpackSlots: number;
  backpackCap: number;
  storageSlots: number;
  storageCap: number;
  collectionBookSchematics: number;
  collectionBookPeople: number;
}

interface StwMaxStatusResponse {
  ok: boolean;
  accountId: string;
  buildVersion: string;
  progressionMode: string;
  stwMaxApplied: boolean;
  onlineProgressionBlocked: boolean;
  stwTierMode: StwTierMode;
  stwPerkMode: StwPerkMode;
  stwIncludeFounders: boolean;
  powerLevel: number;
  itemPowerLevel: number;
  counts: StwMaxCounts | null;
}

export function StwMaxArmoryPanel() {
  const [tierMode, setTierMode] = useState<StwTierMode>('auto_era_max');
  const [perkMode, setPerkMode] = useState<StwPerkMode>('standard_godroll');
  const [includeFounders, setIncludeFounders] = useState(true);
  const [fillBackpack, setFillBackpack] = useState(true);
  const [fillStorage, setFillStorage] = useState(true);
  const [dropPreset, setDropPreset] = useState<DropPreset>('all');
  const [status, setStatus] = useState<StwMaxStatusResponse | null>(null);
  const [busyAction, setBusyAction] = useState<'apply' | 'reset' | 'drop' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cardBust, setCardBust] = useState<number>(() => Date.now());

  const loadStatus = async () => {
    try {
      const res = await fetch('/api/projectr/stw/status');
      const data = (await res.json()) as StwMaxStatusResponse;
      if (data.ok) {
        setStatus(data);
        setTierMode(data.stwTierMode || 'auto_era_max');
        setPerkMode(data.stwPerkMode || 'standard_godroll');
        setIncludeFounders(data.stwIncludeFounders !== false);
      }
    } catch {
      // Best-effort initial status load
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleApplyMax = async () => {
    setBusyAction('apply');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/projectr/stw/max-inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tierMode, perkMode, includeFounders, fillBackpack, fillStorage }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        powerLevel?: number;
        itemPowerLevel?: number;
        counts?: StwMaxCounts;
      };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not update armory.');
      setMessage(
        `Armory updated to PL ${data.powerLevel} (Items PL ${data.itemPowerLevel}). ${data.counts?.schematics ?? 0} schematics ready.`,
      );
      setCardBust(Date.now());
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update armory.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReset = async () => {
    setBusyAction('reset');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/projectr/stw/reset-inventory', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not reset inventory.');
      setMessage('Inventory reset to default.');
      setCardBust(Date.now());
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset inventory.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDropPack = async () => {
    setBusyAction('drop');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/projectr/stw/drop-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset: dropPreset }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        backpackSlots?: number;
        backpackCap?: number;
      };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not fill backpack.');
      setMessage(`Backpack filled to ${data.backpackSlots}/${data.backpackCap} slots.`);
      setCardBust(Date.now());
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fill backpack.');
    } finally {
      setBusyAction(null);
    }
  };

  const accountId = status?.accountId || 'ProjectR_OfflineUser';
  const summaryCardUrl = `/api/projectr/stw/summary-card/${encodeURIComponent(accountId)}.png?v=${cardBust}`;

  const handleDownloadCard = async () => {
    try {
      const res = await fetch(summaryCardUrl);
      if (!res.ok) throw new Error('Summary card download failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stw_summary_${accountId}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  return (
    <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 space-y-5 shadow-[0_2px_12px_rgba(0,0,0,0.24)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
            Full Armory &amp; Perks
          </h2>
          <p className="mt-0.5 text-[13px] text-[#8E8E93]">
            Configure Power Level, weapon perks, backpack, and storage.
          </p>
        </div>
        <span className="text-[12px] font-medium tabular-nums text-[#8E8E93] shrink-0">
          {status?.stwMaxApplied ? 'Max Active' : 'Standard'}
        </span>
      </div>

      {/* Apple Settings-Style Grouped Controls */}
      <div className="rounded-2xl bg-[#2C2C2E]/60 border border-white/[0.06] divide-y divide-white/[0.07] text-[13px]">
        <label className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-[#F5F5F7]">Power Tier</span>
          <select
            value={tierMode}
            onChange={(e) => setTierMode(e.target.value as StwTierMode)}
            className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
          >
            <option value="auto_era_max">Automatic Max</option>
            <option value="pl_130">PL 130 Classic</option>
            <option value="pl_144">PL 144 Supercharged</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-[#F5F5F7]">Perk Preset</span>
          <select
            value={perkMode}
            onChange={(e) => setPerkMode(e.target.value as StwPerkMode)}
            className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
          >
            <option value="standard_godroll">Legendary Rolls</option>
            <option value="legacy_double_element">Dual Element</option>
            <option value="modded_6x_godroll">Full Custom Perks</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-[#F5F5F7]">Backpack Pack</span>
          <select
            value={dropPreset}
            onChange={(e) => setDropPreset(e.target.value as DropPreset)}
            className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
          >
            <option value="all">All Weapons</option>
            <option value="msk">Storm King Mythics</option>
            <option value="founders">Founder&apos;s Set</option>
            <option value="traps">All Traps</option>
          </select>
        </label>

        {[
          { label: "Include Founder's Items", checked: includeFounders, onChange: setIncludeFounders },
          { label: 'Fill Backpack (240 Slots)', checked: fillBackpack, onChange: setFillBackpack },
          { label: 'Fill Storage (160 Slots)', checked: fillStorage, onChange: setFillStorage },
        ].map((toggle) => (
          <label
            key={toggle.label}
            className="flex items-center justify-between gap-4 px-4 py-3 cursor-pointer"
          >
            <span className="text-[#F5F5F7]">{toggle.label}</span>
            <input
              type="checkbox"
              checked={toggle.checked}
              onChange={(e) => toggle.onChange(e.target.checked)}
              className="w-4 h-4 accent-[#30D158] cursor-pointer"
            />
          </label>
        ))}
      </div>

      {/* Compact Action Row */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleApplyMax()}
          className="col-span-2 sm:col-span-1 h-10 px-4 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-[13px] font-semibold text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          {busyAction === 'apply' ? 'Applying…' : 'Apply Max Armory'}
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleDropPack()}
          className="h-10 px-4 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-50 text-[13px] font-medium text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Package className="w-4 h-4" />
          {busyAction === 'drop' ? 'Filling…' : 'Fill Backpack'}
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleReset()}
          className="h-10 px-4 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-50 text-[13px] font-medium text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          {busyAction === 'reset' ? 'Resetting…' : 'Reset'}
        </button>

        <button
          type="button"
          onClick={() => void handleDownloadCard()}
          className="col-span-2 sm:col-span-1 sm:ml-auto h-10 px-4 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[13px] font-medium text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Save Card
        </button>
      </div>

      {message ? (
        <div className="rounded-xl bg-[#30D158]/15 border border-[#30D158]/30 px-3.5 py-2.5 text-[13px] text-[#30D158]">
          {message}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-xl bg-[#FF453A]/15 border border-[#FF453A]/30 px-3.5 py-2.5 text-[13px] text-[#FF453A]">
          {error}
        </div>
      ) : null}

      {/* Clean Tabular Stats Grid */}
      {status?.counts ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            { label: 'Power Level', value: `PL ${status.powerLevel}` },
            { label: 'Schematics', value: status.counts.schematics.toLocaleString() },
            { label: 'Heroes', value: status.counts.heroes.toLocaleString() },
            { label: 'Survivors', value: status.counts.survivors.toLocaleString() },
            { label: 'Backpack', value: `${status.counts.backpackSlots}/${status.counts.backpackCap}` },
            { label: 'Storage', value: `${status.counts.storageSlots}/${status.counts.storageCap}` },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl bg-[#2C2C2E]/60 border border-white/[0.06] px-3 py-2.5"
            >
              <div className="text-[11px] text-[#8E8E93]">{stat.label}</div>
              <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-[#F5F5F7]">
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="rounded-2xl overflow-hidden bg-[#0B0B0D] border border-white/[0.08]">
        <img
          src={summaryCardUrl}
          alt="Save the World Armory Summary"
          className="w-full h-auto block"
        />
      </div>
    </div>
  );
}
