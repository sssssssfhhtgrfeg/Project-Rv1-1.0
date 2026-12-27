import { useEffect, useState } from 'react';
import { Download, Lock, Package, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';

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
  updatedAt?: string;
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
      // Initial status load is best-effort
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
        body: JSON.stringify({
          tierMode,
          perkMode,
          includeFounders,
          fillBackpack,
          fillStorage,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        powerLevel?: number;
        itemPowerLevel?: number;
        counts?: StwMaxCounts;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to apply STW Max Inventory.');
      }
      setMessage(
        `Applied STW Max (PL ${data.powerLevel}, Item PL ${data.itemPowerLevel}): ${data.counts?.schematics ?? 0} schematics, ${data.counts?.backpackSlots ?? 0}/${data.counts?.backpackCap ?? 240} backpack, ${data.counts?.storageSlots ?? 0}/${data.counts?.storageCap ?? 160} storage. Online Progression locked (403).`,
      );
      setCardBust(Date.now());
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply STW Max Inventory.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReset = async () => {
    setBusyAction('reset');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/projectr/stw/reset-inventory', {
        method: 'POST',
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to reset STW inventory.');
      }
      setMessage('Reset STW Cross-Era Max state. Online Progression guard cleared.');
      setCardBust(Date.now());
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset STW inventory.');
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
        preset?: string;
        backpackSlots?: number;
        backpackCap?: number;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to apply STW Drop Pack.');
      }
      setMessage(
        `Drop pack "${data.preset?.toUpperCase()}" filled Backpack to ${data.backpackSlots}/${data.backpackCap} slots (theater0).`,
      );
      setCardBust(Date.now());
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply STW Drop Pack.');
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
    <div className="rounded-xl border border-amber-500/30 bg-zinc-950/90 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div>
          <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" />
            STW Max Inventory &amp; Modded Armory (Cross-Era Cert-CL-3532353 → v44.10+)
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Clean released-only catalog: zero TBD, zero unreleased, zero duplicates (UUIDv5 idempotent), zero pink &quot;PH&quot; icons.
          </p>
        </div>
        {status?.onlineProgressionBlocked ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-500/40 bg-amber-950/50 text-[11px] font-mono text-amber-200">
            <Lock className="w-3 h-3" />
            Sandbox Locked (403 Online Guard)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-700 bg-zinc-900 text-[11px] font-mono text-zinc-300">
            Standard Mode
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-zinc-400 block">Tier Mode</span>
          <select
            value={tierMode}
            onChange={(e) => setTierMode(e.target.value as StwTierMode)}
            className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
          >
            <option value="auto_era_max">Auto-Era Max</option>
            <option value="pl_130">PL 130 (Legacy Cap)</option>
            <option value="pl_144">PL 144 (Supercharged)</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-zinc-400 block">Perk Preset</span>
          <select
            value={perkMode}
            onChange={(e) => setPerkMode(e.target.value as StwPerkMode)}
            className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
          >
            <option value="standard_godroll">Standard God-Roll</option>
            <option value="legacy_double_element">Legacy Dual-Element (Sandbox)</option>
            <option value="modded_6x_godroll">Modded 6x God-Roll (Sandbox)</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-zinc-400 block">Drop Pack Preset</span>
          <select
            value={dropPreset}
            onChange={(e) => setDropPreset(e.target.value as DropPreset)}
            className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
          >
            <option value="all">All Ranged &amp; Melee Weapons</option>
            <option value="msk">Storm King Mythics (5)</option>
            <option value="founders">Founder&apos;s Exclusives</option>
            <option value="traps">All 15 Canonical Traps</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-5 text-xs text-zinc-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includeFounders}
            onChange={(e) => setIncludeFounders(e.target.checked)}
            className="accent-amber-400"
          />
          Include Founder&apos;s Pack Exclusives
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={fillBackpack}
            onChange={(e) => setFillBackpack(e.target.checked)}
            className="accent-amber-400"
          />
          Fill Backpack (≤ 240 slots)
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={fillStorage}
            onChange={(e) => setFillStorage(e.target.checked)}
            className="accent-amber-400"
          />
          Fill Storage (≤ 160 slots)
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleApplyMax()}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-xs font-semibold text-black"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {busyAction === 'apply' ? 'Applying Max…' : 'Apply Max Inventory'}
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleDropPack()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-sky-500/40 bg-sky-950/50 hover:bg-sky-900/60 disabled:opacity-50 text-xs font-semibold text-sky-200"
        >
          <Package className="w-3.5 h-3.5" />
          {busyAction === 'drop' ? 'Filling Backpack…' : 'Drop Pack'}
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleReset()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-xs font-semibold text-zinc-200"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {busyAction === 'reset' ? 'Resetting…' : 'Reset Inventory'}
        </button>

        <button
          type="button"
          onClick={() => void handleDownloadCard()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/50 hover:bg-emerald-900/60 text-xs font-semibold text-emerald-200 ml-auto"
        >
          <Download className="w-3.5 h-3.5" />
          Download 1920×1080 PNG
        </button>
      </div>

      {message ? (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
          {message}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      ) : null}

      {status?.counts ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] font-mono">
          <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
            <div className="text-zinc-500">Power Level</div>
            <div className="text-amber-300 font-bold">PL {status.powerLevel}</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
            <div className="text-zinc-500">Schematics</div>
            <div className="text-sky-300 font-bold">{status.counts.schematics}</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
            <div className="text-zinc-500">Heroes</div>
            <div className="text-orange-300 font-bold">{status.counts.heroes}</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
            <div className="text-zinc-500">Survivors</div>
            <div className="text-yellow-300 font-bold">{status.counts.survivors}</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
            <div className="text-zinc-500">Backpack</div>
            <div className="text-emerald-300 font-bold">
              {status.counts.backpackSlots}/{status.counts.backpackCap}
            </div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
            <div className="text-zinc-500">Storage</div>
            <div className="text-violet-300 font-bold">
              {status.counts.storageSlots}/{status.counts.storageCap}
            </div>
          </div>
        </div>
      ) : null}

      <div className="border border-zinc-800 rounded-md bg-black p-2 overflow-hidden">
        <img
          src={summaryCardUrl}
          alt="Save the World Max Command Armory 1920x1080 Summary Card"
          className="w-full h-auto rounded"
        />
      </div>
    </div>
  );
}
