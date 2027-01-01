import { useEffect, useRef, useState } from 'react';
import { Download, Play, Volume2, VolumeX } from 'lucide-react';

export type LandingTargetView =
  | 'download'
  | 'hybrid-dev'
  | 'lobby-bots'
  | 'locker-stats'
  | 'stw'
  | 'bot-linking'
  | 'slash-commands'
  | 'devices'
  | 'suite-map'
  | 'scope-matrix'
  | 'dataminer';

interface DevsiteHeroLandingProps {
  onNavigate: (view: LandingTargetView) => void;
  buildVersion?: string;
  stwPowerLevel?: number;
}

const SHOWCASE_ITEMS = [
  {
    name: 'Renegade Raider',
    meta: 'Outfit · CID_028',
    img: '/devsite/media/cosmetics/renegade-raider.png',
    rarity: 'pr-rarity-legendary',
  },
  {
    name: '8-Ball',
    meta: 'Outfit · CID_563',
    img: '/devsite/media/cosmetics/eight-ball.png',
    rarity: 'pr-rarity-epic',
  },
  {
    name: 'Midas Gold',
    meta: 'Outfit · CID_690',
    img: '/devsite/media/cosmetics/midas-gold.png',
    rarity: 'pr-rarity-legendary',
  },
  {
    name: 'Banana Agent Gold',
    meta: 'Outfit · CID_694',
    img: '/devsite/media/cosmetics/banana-gold.png',
    rarity: 'pr-rarity-epic',
  },
  {
    name: 'Medieval',
    meta: 'Outfit · CID_035',
    img: '/devsite/media/cosmetics/medieval.png',
    rarity: 'pr-rarity-rare',
  },
  {
    name: 'Octane Classic',
    meta: 'Car Body · Octane',
    img: '/devsite/media/cosmetics/octane.png',
    rarity: 'pr-rarity-rare',
  },
  {
    name: 'Sparks Guitar',
    meta: 'Instrument · Classic',
    img: '/devsite/media/cosmetics/sparks-guitar.png',
    rarity: 'pr-rarity-legendary',
  },
  {
    name: 'Recruit Classic',
    meta: 'Outfit · Default',
    img: '/devsite/media/cosmetics/default.png',
    rarity: 'pr-rarity-dark',
  },
];

const ERA_LABELS = [
  'OT1',
  'OT6.5',
  'OT10',
  'OT11',
  'Chapter 1',
  'Chapter 2',
  'Chapter 3',
  'Chapter 4',
  'Chapter 5',
  'Chapter 6',
  'v44.10+',
];

export function DevsiteHeroLanding({
  onNavigate,
  buildVersion = '44.10',
  stwPowerLevel = 145,
}: DevsiteHeroLandingProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [soundOn, setSoundOn] = useState(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    v.currentTime = 0;
    void v.play().catch(() => {
      // Autoplay may be blocked by user preferences
    });
  }, []);

  const handleReplay = () => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = 0;
    void v.play().catch(() => {});
  };

  const handleToggleSound = () => {
    const v = videoRef.current;
    if (!v) return;
    const next = !soundOn;
    v.muted = !next;
    setSoundOn(next);
    void v.play().catch(() => {});
  };

  return (
    <div className="w-full">
      {/* Full-bleed Hero with intro video */}
      <section className="relative min-h-[84vh] flex items-end overflow-hidden border-b border-white/10">
        <video
          ref={videoRef}
          playsInline
          loop
          muted={!soundOn}
          preload="auto"
          className="absolute inset-0 w-full h-full object-cover brightness-90 contrast-105"
        >
          <source src="/devsite/media/intro.mp4" type="video/mp4" />
        </video>
        <div className="absolute inset-0 pr-hero-scrim pointer-events-none" />

        <div className="relative z-10 w-full max-w-[1180px] mx-auto px-6 pt-28 pb-16">
          <div className="text-xs font-semibold tracking-[0.14em] uppercase text-[#64d2ff] mb-4">
            Project R · V4.0.0 · Massive Overhaul · Active build v{buildVersion.replace(/^v/i, '')}
          </div>
          <h1 className="pr-hero-title text-[clamp(3.75rem,11vw,9.5rem)] font-bold leading-[0.9] tracking-[-0.055em] text-balance">
            Project R
          </h1>
          <p className="mt-5 text-[clamp(1.25rem,2.4vw,1.9rem)] font-semibold tracking-[-0.02em] text-[#f5f5f7]">
            Every era. One suite.
          </p>
          <p className="mt-3 max-w-[640px] text-[16px] sm:text-[17px] leading-relaxed text-[#a1a1a6]">
            Jump back through OT1 to v44.10+. Play solo offline on 127.0.0.1, or squad up with friends on your own private LAN.
            Powered by a Rust backend, a C++20 gameserver, Save the World Max Armory, Lobby Bots, and a companion Discord bot.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('locker-stats')}
              className="inline-flex items-center gap-2 rounded-full bg-[#2997ff] hover:bg-[#3aa3ff] px-6 py-2.5 text-sm font-semibold text-white transition-transform hover:-translate-y-0.5 cursor-pointer whitespace-nowrap"
            >
              Open Locker &amp; Stats
            </button>
            <button
              type="button"
              onClick={() => onNavigate('stw')}
              className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md px-5 py-2.5 text-sm font-semibold text-[#f5f5f7] transition-colors cursor-pointer whitespace-nowrap"
            >
              Save the World
            </button>
            <button
              type="button"
              onClick={handleReplay}
              className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md px-4 py-2.5 text-sm font-medium text-[#f5f5f7] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Replay intro
            </button>
            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundOn}
              className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md px-4 py-2.5 text-sm font-medium text-[#f5f5f7] transition-colors cursor-pointer whitespace-nowrap"
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {soundOn ? 'Sound on' : 'Sound off'}
            </button>
          </div>
          <p className="mt-4 text-xs text-[#8E8E93]">
            Private local sessions with verified cosmetic artwork and Save the World support.
          </p>
        </div>
      </section>

      {/* Era overview */}
      <section className="py-24 px-6 border-b border-white/10">
        <div className="max-w-[1180px] mx-auto">
          <div className="text-xs font-bold tracking-[0.12em] uppercase text-[#2997ff]">
            Built for every era
          </div>
          <h2 className="mt-3 text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#f5f5f7] text-balance">
            From the first alpha
            <br />
            <span className="text-[#6e6e73]">to the latest season.</span>
          </h2>
          <p className="mt-4 max-w-[740px] text-[18px] leading-relaxed text-[#a1a1a6]">
            One self-hosted portal for every build. Switch eras, render full BR &amp; STW locker collages, max Save the World with strict Sandbox isolation, manage local Lobby Bots, and inspect game files.
          </p>
          <div className="mt-8 flex flex-wrap gap-2.5 text-xs font-semibold text-[#a1a1a6]">
            {ERA_LABELS.map((era, idx) => (
              <span
                key={era}
                className={
                  idx < 4 || idx === ERA_LABELS.length - 1
                    ? 'px-3.5 py-1.5 rounded-full bg-[#2997ff]/15 text-[#cfe8ff] border border-[#2997ff]/40'
                    : 'px-3.5 py-1.5 rounded-full bg-[#101013] border border-white/10'
                }
              >
                {era}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Offline & Private LAN cards */}
      <section className="py-24 px-6 border-b border-white/10">
        <div className="max-w-[1180px] mx-auto">
          <div className="text-xs font-bold tracking-[0.12em] uppercase text-[#2997ff]">
            Offline &amp; Private LAN
          </div>
          <h2 className="mt-3 text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#f5f5f7] text-balance">
            Solo when you want.
            <br />
            <span className="text-[#6e6e73]">Squad up on your LAN.</span>
          </h2>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="pr-card p-8 flex flex-col justify-between gap-6">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-[#64d2ff] mb-3">
                  Offline Single Player
                </div>
                <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#f5f5f7]">
                  Loopback session on 127.0.0.1
                </h3>
                <p className="mt-2 text-[15px] text-[#a1a1a6] leading-relaxed">
                  Zero internet needed. Your vault lives in <span className="font-mono text-[#f5f5f7]">offline_vault.redb</span> so unlocking cosmetics, testing builds, or maxing STW never touches shared lobbies.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('hybrid-dev')}
                className="self-start text-sm font-semibold text-[#2997ff] hover:text-[#64d2ff] transition-colors cursor-pointer"
              >
                Open Portal Sync &amp; Launcher →
              </button>
            </div>

            <div className="pr-card p-8 flex flex-col justify-between gap-6">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-[#30d158] mb-3">
                  Online Multiplayer · Private LAN
                </div>
                <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#f5f5f7]">
                  Play with friends on your network
                </h3>
                <p className="mt-2 text-[15px] text-[#a1a1a6] leading-relaxed">
                  Host on your private LAN IPv4 so PC, handheld, Mac, Linux, or LAN-bridged consoles can join using <span className="font-mono text-[#f5f5f7]">online_vault.redb</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('devices')}
                className="self-start text-sm font-semibold text-[#2997ff] hover:text-[#64d2ff] transition-colors cursor-pointer"
              >
                Open Hardware &amp; Tutorials →
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Cosmetic Showcase */}
      <section className="py-24 px-6 border-b border-white/10">
        <div className="max-w-[1180px] mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="text-xs font-bold tracking-[0.12em] uppercase text-[#2997ff]">
                Locker Showcase
              </div>
              <h2 className="mt-3 text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#f5f5f7] text-balance">
                Real PNG renders.
                <br />
                <span className="text-[#6e6e73]">Zero placeholder icons.</span>
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('locker-stats')}
              className="self-start md:self-auto rounded-full bg-white/10 hover:bg-white/20 px-5 py-2.5 text-sm font-semibold text-[#f5f5f7] transition-colors cursor-pointer whitespace-nowrap"
            >
              Open Full Locker Checker
            </button>
          </div>

          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 gap-4">
            {SHOWCASE_ITEMS.map((item) => (
              <div key={item.name} className={`pr-show-card ${item.rarity} p-4 flex flex-col`}>
                <div className="aspect-square w-full flex items-center justify-center">
                  <img
                    src={item.img}
                    alt={`${item.name} cosmetic render`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain drop-shadow-[0_18px_24px_rgba(0,0,0,0.55)]"
                  />
                </div>
                <div className="mt-3 font-semibold text-[15px] tracking-[-0.01em] text-[#f5f5f7]">
                  {item.name}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11.5px] text-[#a1a1a6]">
                  <span>{item.meta}</span>
                  <a
                    href={item.img}
                    download
                    className="inline-flex items-center gap-1 font-semibold text-[#64d2ff] hover:underline"
                  >
                    <Download className="w-3 h-3" />
                    PNG
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Save the World */}
      <section className="py-24 px-6 border-b border-white/10">
        <div className="max-w-[1180px] mx-auto">
          <div className="text-xs font-bold tracking-[0.12em] uppercase text-[#0A84FF]">
            Save the World · Full Armory
          </div>
          <h2 className="mt-3 text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#f5f5f7] text-balance">
            Every Founder. Every Mythic.
            <br />
            <span className="text-[#8E8E93]">PL {stwPowerLevel} ready.</span>
          </h2>
          <p className="mt-4 max-w-[740px] text-[18px] leading-relaxed text-[#8E8E93]">
            Complete Save the World armory with heroes, survivors, defenders, traps, and weapon schematics—ready to browse, customize, and export at full resolution.
          </p>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="pr-card p-8 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-[0.08em] text-[#f5c451]">
                Verified Exclusives
              </div>
              <h3 className="text-xl font-semibold text-[#f5f5f7]">
                Founders, Mythics &amp; Platform Packs
              </h3>
              <ul className="space-y-2 text-[14.5px] text-[#a1a1a6] list-disc pl-5">
                <li><strong className="text-[#f5f5f7]">Founders:</strong> Nocturno, Drumroll, Deconstructor, Quickshot, Blazing Masamune, Revolt, Heroes &amp; Defenders.</li>
                <li><strong className="text-[#f5f5f7]">Storm King Mythics:</strong> Scourge, Wrath, Ravager, Fury &amp; Onslaught.</li>
                <li><strong className="text-[#f5f5f7]">Platform &amp; Starters:</strong> PS+, Xbox, Twitch Prime, Battle Breakers, Metal Team Leader through Vinderman 2.0, and Birthday Brigade.</li>
              </ul>
            </div>
            <div className="pr-card p-8 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-[0.08em] text-[#64d2ff]">
                Cross-Era &amp; Isolated
              </div>
              <h3 className="text-xl font-semibold text-[#f5f5f7]">
                PL 130 / PL 144 &amp; Sandbox Lock
              </h3>
              <ul className="space-y-2 text-[14.5px] text-[#a1a1a6] list-disc pl-5">
                <li><strong className="text-[#f5f5f7]">Era Caps:</strong> Pre-Recombobulator Skill Tree, Hero Loadouts PL 130/131, and Ventures 50 / PL 145.</li>
                <li><strong className="text-[#f5f5f7]">Perk Presets:</strong> Standard God-Roll, Legacy Dual-Element, and Modded 6x (Sandbox only).</li>
                <li><strong className="text-[#f5f5f7]">403 Online Guard:</strong> Online Progression commits are blocked until STW max is reset.</li>
              </ul>
            </div>
          </div>

          <div className="mt-8">
            <button
              type="button"
              onClick={() => onNavigate('stw')}
              className="inline-flex items-center gap-2 rounded-full bg-[#2997ff] hover:bg-[#3aa3ff] px-6 py-2.5 text-sm font-semibold text-white transition-transform hover:-translate-y-0.5 cursor-pointer"
            >
              Open Save the World Tab
            </button>
          </div>
        </div>
      </section>

      {/* Lobby Bots */}
      <section className="py-24 px-6 border-b border-white/10">
        <div className="max-w-[1180px] mx-auto">
          <div className="text-xs font-bold tracking-[0.12em] uppercase text-[#30d158]">
            Lobby Bots · Local Backend
          </div>
          <h2 className="mt-3 text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#f5f5f7] text-balance">
            A full lobby,
            <br />
            <span className="text-[#6e6e73]">without a login.</span>
          </h2>

          <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-7 bg-[#060709] border border-white/10 rounded-[22px] p-6 font-mono text-[12.5px] leading-relaxed text-[#b9c6d8] overflow-x-auto">
              <div className="text-[#5b6572]"># Portal: Lobby Bots (Local) → Spawn Instant Virtual Bot</div>
              <div>
                <span className="text-[#6cb6ff]">&gt;</span> /bot spawn name:{' '}
                <span className="text-[#f5c451]">&quot;Renegade Bot&quot;</span> preset:{' '}
                <span className="text-[#f5c451]">&quot;Gold Flex&quot;</span>
              </div>
              <div>
                <span className="text-[#6ee7a0]">OK</span> bot_84949241 spawned · VIRTUAL · IdleInLobby
              </div>
              <div className="text-[#5b6572] mt-2"># In local party chat</div>
              <div>
                <span className="text-[#6cb6ff]">&gt;</span> !skin Renegade Raider{' '}
                <span className="text-[#6ee7a0]">→ AthenaCharacter:CID_028_Athena_Commando_F</span>
              </div>
              <div>
                <span className="text-[#6cb6ff]">&gt;</span> !emote Floss{' '}
                <span className="text-[#6ee7a0]">→ AthenaDance:EID_Floss</span>
              </div>
              <div>
                <span className="text-[#6cb6ff]">&gt;</span> !ready{' '}
                <span className="text-[#6ee7a0]">→ Ready · leaves on match launch (bot_lobby)</span>
              </div>
            </div>

            <div className="lg:col-span-5 pr-card p-8 flex flex-col justify-between gap-6">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-[#f5c451] mb-3">
                  Virtual or Encrypted Linked
                </div>
                <h3 className="text-xl font-semibold text-[#f5f5f7]">Local party engine &amp; presets</h3>
                <p className="mt-2 text-[15px] text-[#a1a1a6] leading-relaxed">
                  Bots live strictly inside your local backend and XMPP bridge. Linked entries stay encrypted in SQLite with AES-256-GCM and never connect to live Epic servers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('lobby-bots')}
                className="self-start text-sm font-semibold text-[#2997ff] hover:text-[#64d2ff] transition-colors cursor-pointer"
              >
                Manage Lobby Bots →
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Suite quick jump directory */}
      <section className="py-24 px-6 border-b border-white/10">
        <div className="max-w-[1180px] mx-auto">
          <div className="text-xs font-bold tracking-[0.12em] uppercase text-[#2997ff]">
            Everything included
          </div>
          <h2 className="mt-3 text-[clamp(2rem,4vw,3.25rem)] font-bold leading-[1.06] tracking-[-0.04em] text-[#f5f5f7] text-balance">
            Jump straight into any tool.
          </h2>
          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { id: 'download' as const, title: 'Download & Install', desc: 'Get installers, pick Offline or Private LAN mode, and check setup status.' },
              { id: 'dataminer' as const, title: 'Dataminer Studio (V4)', desc: 'AES keyring hot-reloading, .pak/.utoc diffs, calendar events, banner catalog & asset browser.' },
              { id: 'bot-linking' as const, title: 'Discord Bot & Servers', desc: 'Sign in with Discord, link your server, and sync slash commands.' },
              { id: 'slash-commands' as const, title: 'Slash Commands', desc: 'Browse and filter every command including /stw-exclusives and /bot.' },
              { id: 'suite-map' as const, title: 'Suite Architecture', desc: 'View binaries, modules, and loopback ports (:3000, :3551, :3552, :3553).' },
              { id: 'scope-matrix' as const, title: 'Scope & Exclusions', desc: 'Clear breakdown of supported offline features vs. live-service limits.' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className="pr-card p-6 text-left hover:border-white/25 transition-colors cursor-pointer flex flex-col justify-between gap-3"
              >
                <div>
                  <h3 className="text-base font-semibold text-[#f5f5f7]">{item.title}</h3>
                  <p className="mt-1.5 text-sm text-[#a1a1a6] leading-relaxed">{item.desc}</p>
                </div>
                <span className="text-xs font-semibold text-[#2997ff]">Open →</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Closing band */}
      <section className="py-28 px-6 text-center">
        <div className="max-w-[900px] mx-auto">
          <h2 className="text-[clamp(2.5rem,7vw,5.5rem)] font-bold tracking-[-0.05em] leading-none text-[#f5f5f7]">
            Your era.
            <br />
            Your rules.
          </h2>
          <p className="mt-5 text-[18px] text-[#a1a1a6] max-w-[580px] mx-auto">
            Build it locally. Play offline. Squad up on your LAN. Keep everything on your machine.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={handleReplay}
              className="inline-flex items-center gap-2 rounded-full bg-[#2997ff] hover:bg-[#3aa3ff] px-6 py-2.5 text-sm font-semibold text-white cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Replay intro
            </button>
            <button
              type="button"
              onClick={() => onNavigate('download')}
              className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 px-6 py-2.5 text-sm font-semibold text-[#f5f5f7] cursor-pointer"
            >
              Download &amp; Install
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
