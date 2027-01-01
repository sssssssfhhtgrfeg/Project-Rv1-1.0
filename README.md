# 🎮 Project R — `V4.0.0` (V4 Massive Overhaul)

**Jump back through every era of Fortnite — solo offline or on your private LAN. Built for every platform and every hardware tier we support: Windows PCs, gaming laptops, Windows handhelds, Linux desktops, Steam Deck, Chromebook, Mac (Apple Silicon & Intel), Xbox Dev Mode and jailbroken PS5.**

**Links:** [Multiplayer Site (Online / Private LAN)](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/multiplayer/) · [Offline Site (Single-Player)](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/) · [Discord Server](https://discord.gg/EU5dTS8aTf) · [GitHub Repository](https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0)

> **Discord login:** Discord sign-in runs on the local portal (`npm run dev` / `bun run dev` on port 3000). The static GitHub Pages site has no backend, so it cannot log in.
>
> **Lobby bots need no Rust backend:** the portal now has a built-in lobby-bot engine. Run only the portal and the **Lobby Bots** tab and Discord `/bot` commands work.

![Release](https://img.shields.io/badge/Release-V4.0.0-ff6b35?style=for-the-badge)
![Build](https://img.shields.io/badge/Build-2027.01.00-2563eb?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Steam%20Deck%20%7C%20Handheld%20%7C%20Chromebook%20%7C%20Xbox%20Dev%20Mode%20%7C%20PS5-10b981?style=for-the-badge)
![Hardware](https://img.shields.io/badge/Hardware-Low--Spec%20%7C%20Mid--Range%20%7C%20Workstation-8b5cf6?style=for-the-badge)

> [!TIP]
> **New in `V4.0.0` (The Massive Overhaul):** 1:1 v44.10 live parity (live news, playlists in content pages, in-game mode follows the selected playlist), finished **banner support** (1043 icons and 44 colors with validation), the **Infinite Royale handoff** (HMAC-SHA256 signed win level sync), **Save the World survivors and loot**, a clean backend vault (legacy `projectr_vault.redb` removed), Unlock All + STW as the only unlock mode, and a repo-wide bug sweep that turns CI green. The V3 Dataminer Studio, Creative 1.0 and built-in lobby bots stay in place.

---

## 📚 Table of Contents

- [✨ What's Inside](#-whats-inside-v400-massive-overhaul)
- [🚀 What's New in V4.0.0](#-whats-new-in-v400--massive-overhaul)
- [🖥️ Platform & Hardware Support](#platform-and-hardware-support)
- [🚀 Quick Start Tutorials](#-quick-start-tutorials)
  - [Tutorial 1 — Run the Portal Only (Fastest)](#tutorial-1--run-the-portal-only-fastest)
  - [Tutorial 2 — Lobby Bots Online Without the Backend](#tutorial-2--lobby-bots-online-without-the-backend)
  - [Tutorial 3 — Optional Rust Backend](#tutorial-3--optional-rust-backend)
  - [Tutorial 4 — Discord Bot and Slash Commands](#tutorial-4--discord-bot-and-slash-commands)
- [🎯 Platform Tutorials (All 9 Targets)](#-platform-tutorials-all-9-targets)
  - [Windows Desktop](#1-windows-desktop-x64)
  - [Gaming Laptop](#2-gaming-laptop-144hz240hz-dx12)
  - [Windows Handheld](#3-windows-handheld-rog-ally--legion-go--msi-claw)
  - [Linux Desktop](#4-linux-desktop-ubuntu--fedora--arch--proton)
  - [Steam Deck / Linux Handheld](#5-steam-deck--linux-handheld-steamos--bazzite)
  - [Chromebook](#6-chromebook-chromeos-linux--crostini)
  - [Mac](#7-mac-apple-silicon--intel)
  - [Xbox Dev Mode](#8-xbox-dev-mode-series-xs--xbox-one)
  - [Jailbroken PS5](#9-jailbroken-ps5-etahen--kstuff--itemzflow)
- [🧩 Feature Tutorials](#-feature-tutorials)
  - [Portal Sync](#tutorial--portal-sync)
  - [Dataminer Studio](#tutorial--dataminer-studio)
  - [In-Game Showcase Commands](#tutorial--in-game-showcase-commands)
  - [Save the World Tools](#tutorial--save-the-world-tools)
  - [Offline Single Player vs Online Multiplayer (Private LAN)](#tutorial--offline-single-player-vs-online-multiplayer-private-lan)
  - [Offline Site & Multiplayer Site](#tutorial--offline-site--multiplayer-site)
  - [Local Emote Path](#tutorial--local-emote-path)
- [🦾 Lobby Bots Reference](#-lobby-bots-reference)
- [🔧 Environment Variables](#-environment-variables)
- [🛠️ Troubleshooting](#troubleshooting-guide)
- [🚫 Scope and Limits (No List)](#-scope-and-limits-no-list)

---

## ✨ What's Inside (V4.0.0 Massive Overhaul)

- **🎯 1:1 v44.10 Live Parity:** Live v44.10 news feed, v44.10 playlists in content pages, the in-game mode follows the selected playlist, and the gameserver follows live playlist changes while a session runs.
- **🎌 Banner Support:** Full official banner catalog — 1043 icons and 44 colors. Banners are granted in Unlock All, validated on every `SetBattleRoyaleBanner` and `SetCosmeticLockerBanner` call, synced through the portal, backend and gameserver, and shown in the portal Locker and Locker Checker.
- **♾️ Infinite Royale Handoff:** Every Battle Royale win sets or levels up Infinite Royale. The gameserver sends an HMAC-SHA256 signed result to the backend, which stores it, exposes it on the API and mirrors it into matchmaking attributes.
- **🧟 Save the World Survivors & Loot:** Survivors spawn in STW missions and can be rescued for BluGlo and XP. Loot pickups spawn on a timer and grant BluGlo, ammo, materials, potions, chests and XP. The outpost summary reports both counts.
- **🔒 Unlock All + STW Only:** One unlock mode, official My Locker releases only. No V-Bucks for kills, wins, STW or Creative. Wallet cap 250,000. Default display name `mcarmiela`, default Victory Crowns `2840`. Built-in emotes stay owned and show in the locker check, but cannot be equipped in the Dance slot.
- **🧹 Clean Vault & Green CI:** The legacy `ProjectR_Data/projectr_vault.redb` vault is removed, duplicate Cargo dependencies are gone, offline STW metadata and Fortnite.gg IDs are bundled, and every Rust, g++ and TypeScript check passes.

### V3 foundation (kept in V4.0.0)

- **🛡️ Save the World Hub (Portal Tab):** A dedicated **Save the World** portal tab with four tools: **Max Inventory & Perks** (cross-era STW max from `Cert-CL-3532353` to `v44.10+`, modded perks, Backpack/Storage fill and the 1920×1080 summary card), **Armory Collage Checker** (released-only STW armory collage with real PNG renders), **Founders & Exclusives** (verified Founder's Pack, promotional and Storm King catalog with bundle grants) and **Missions** (Stonewood through Twine Peaks PL 145). Applying STW max blocks Online Progression commits with HTTP `403` until you reset the STW inventory.
- **🦾 Lobby Bots Built Into the Portal (No Backend Needed):** The portal starts its own lobby-bot engine on `/api/lobby-bots` and `/ws/lobby-bots`. Spawn, customize and party up bots from the **Lobby Bots** tab or with Discord `/bot` commands using only the portal. If the optional Rust backend is running, the portal uses it instead (same API, plus local XMPP presence).
- **🔍 Adaptive `.pak`/`.utoc` Asset Diff Scanner:** Automatically detects system hardware tiers (Low-Spec 256MB streamed chunking, Mid-Range parallel indexing, and Workstation `mmap`), scans installed Fortnite container catalogs, compares assets against baseline (`asset_baseline.json`), and exposes rich JSON, Markdown, and CSV diff reports.
- **🔑 Dynamic AES Keyring & Watcher:** Hot-reload master and per-pak GUID AES keys without restarting the server or client (`POST /api/admin/aes/reload`), complete with background file stabilization guards via `scripts/watch_new_season.py`.
- **📅 Calendar Event & Timeline Simulator:** Toggle live events (`Event_TheEnd_BlackHole`, `Event_Device_Doomsday`, `Event_Galactus_NexusWar`, `Event_BigBang_Multiverse`, `Event_Winterfest_Blizzard`) and playlist overrides directly into `/fortnite/api/calendar/v1/timeline`.
- **🔥 C++20 SEH-Safe Reflection Showcase Engine:** Instant in-game spawner (`!give`, `!skin`, `!emote`, `!event`, `!freeze`, `!freecam`, `!god`, `!dump`) backed by `GUObjectArray` reflection and exception-safe memory validation inside `ProjectR_GS.dll`.
- **🕹️ Offline Single-Player & Online Multiplayer (Private LAN) for Older Builds:** Older builds (`OT1` to `v44.10`) run solo offline on `127.0.0.1` or as online multiplayer on your own private LAN. Set the host IPv4 in the portal or launcher, and the backend plus XMPP bridge listen for your squad. Isolated `redb 2.1` vaults (`offline_vault.redb` vs. `online_vault.redb`) keep solo changes apart from shared lobbies. No live Epic connection.
- **🤖 Discord Companion Bot & Web Portal:** Rich Presence, `/status`, `/stats`, `/shop`, `/locker`, `/stw`, `/bot` and the V4.0.0 **Dataminer & Showcase Studio** tab.
- **🖥️ 9 Platform Targets & Adaptive Hardware Tiers:** Windows desktop/laptop/handheld, Linux desktop, Steam Deck, Chromebook (Crostini), Mac (Apple Silicon & Intel), Xbox Dev Mode and jailbroken PS5. Display, scanner and launch settings adapt to your device and hardware tier.

---

<a id="whats-new-in-v4"></a>

## 🚀 What's New in V4.0.0 — Massive Overhaul

V4.0.0 is the largest update of Project R. It finishes the v44.10 (Fortnite Infinite) parity work, finishes banner support, adds Save the World survivors and loot, builds the Infinite Royale handoff, removes the old backend vault, and makes the repository green.

### 1. 1:1 v44.10 Live Parity

- **Live news:** `/fortnite/api/v2/news` serves the v44.10 news feed. The old placeholder news is gone.
- **v44.10 playlists in content pages:** the v44.10 playlists are listed in the portal content pages and in the content pages served by the backend.
- **Mode follows the playlist:** the mode selection comes from the selected playlist. The gameserver follows live playlist changes while a session runs.
- **Locker rules:** Unlock All + STW is the only unlock mode. My Locker grants officially released cosmetics only. Built-in emotes stay owned and show in the locker check, but they cannot be equipped in the Dance slot.
- **Balances:** no V-Bucks are given for kills, wins, Save the World or Creative. The wallet cap is 250,000. Default display name: `mcarmiela`. Default Victory Crowns: `2840` (portal sync range 0–99999).

### 2. Banner Support

- **Full official catalog:** 1043 banner icons and 44 banner colors in `project-r-backend/src/banner_catalog.rs`, taken from `fortnite-api.com/v1/banners` and `v1/banners/colors`.
- **Grant on Unlock All:** every banner icon and color is granted to the `athena` profile in Unlock All mode. Other modes receive the default pair (`StandardBanner1` / `DefaultColor1`).
- **Validated endpoints:** `SetBattleRoyaleBanner` and `SetCosmeticLockerBanner` accept only known icon and color IDs and store `homebase.bannerIconId` / `homebase.bannerColorId`.
- **Portal sync:** `/api/projectr/portal/sync` returns `bannerIcon` and `bannerColor`. The portal Locker and Locker Checker show banner slots and apply them to the profile.
- **Gameserver:** the gameserver reads the equipped banner from the vault and applies it through the portal sync payload.

### 3. Infinite Royale Handoff

- **Win trigger:** every Battle Royale victory (Solo, Duo, Trio, Squad, Zero Build) from a playlist that is not Reload, Blastberry, OG, Arena or Creative sets `is_infinite = true`. The first win sets level 1; each next win adds 1.
- **Signed handoff:** the gameserver sends `POST /internal/match/infinite-state` with `X-ProjectR-Signature`, an HMAC-SHA256 over the JSON body. The secret comes from `PROJECTR_INFINITE_HMAC_SECRET`, then `PROJECTR_ADMIN_SECRET`, then the local fallback `projectr-infinite-royale-local-v44`.
- **Backend state:** the backend stores the state in `AccountVault.infinite_royale`, returns it from `GET /api/projectr/infinite/state` (`POST` sets it), adds `INFINITE_b` and `INFINITELEVEL_i` to matchmaking attributes, and includes `infinite` in the session playlist response.
- **Rewards:** match rewards include `playlist_id`, and the reward payload returns the new `infinite` state.

### 4. Save the World Survivors & Loot

- **Survivors:** missions spawn survivors. Rescue the Survivors spawns up to 4 active and 8 total; other missions start with 1. Rescuing a survivor grants +2 BluGlo and +500 XP.
- **Loot pickups:** missions start with 5 pickups and drop a rotating pickup every 25 seconds (up to 32 active): BluGlo, ammo, wood, stone, metal, potion and chest. Each collect grants +100 XP; BluGlo adds to the BluGlo balance.
- **Outpost summary:** the STW outpost JSON now reports `survivors_rescued` and `loot_collected`.
- **Chat commands:** `/survivor [name]`, `/rescuesurvivor <id>`, `/loot <bluglo|ammo|wood|stone|metal|potion|chest>` and `/collectloot <id>` in the gameserver sandbox (router hooks: `spawn_survivor`, `rescue_survivor`, `spawn_loot_pickup`, `collect_loot`).

### 5. Clean Vault & Green CI

- **Old vault removed:** `ProjectR_Data/projectr_vault.redb` and its `.bak` are deleted. Only the isolated `offline_vault.redb` / `online_vault.redb` vaults remain.
- **Dependency cleanup:** the duplicate `flate2` entry is removed from `Cargo.toml`. The Rust workspace compiles.
- **Offline data bundled:** `data/stw/metadata_index.json` holds the STW metadata index (tracked in git), and the STW checker falls back to the raw GitHub mirror when the jsDelivr mirror returns an error. Static Fortnite.gg numeric IDs let Discord embeds resolve with no cache.
- **Test fixes:** the Rust `project-r-shared` Creative tests compile again, banner items are counted in Fortnite.gg exports, portal sync defaults match the portal (`2840` crowns), and TypeScript tests pass with and without `cache/`.
- **Version:** the suite is `V4.0.0` across `package.json`, the Cargo workspace, the portal, the static sites, the Discord bot and the helper tools.

---

<a id="whats-new-in-v41"></a>

## 🆕 What's New in V4.1.0 — Lobby Tabs, Passes, SpriteDeck & Live Shop

This update closes the remaining v44.10 lobby parity items. Everything works offline and stores its state in the isolated account vault. No live Epic service is used.

### 1. Dynamic Shop Snapshot Import

- **Import a catalog snapshot:** `POST /admin/shop/import-snapshot` (also `POST /api/projectr/admin/shop/import-snapshot`, admin secret protected) accepts a standard `catalog.json` snapshot (`storefronts[].catalogEntries[]` with `itemGrants` or `templateIds`) or a compact `sections[]` / `offers[]` payload.
- **Live storefront sections:** `GET /fortnite/api/storefront/v2/catalog` now returns live-style `storefronts` for Featured, Daily, JamTracks, LEGO, Vehicles, Kicks, Sidekicks, CrossoverBundles and SpecialOffers, with `tileSize`, `sectionId`, `displayAssetPath`, `newDisplayAssetPath` (`DAv2_*`), `metaInfo`, `itemGrants` and `GiftCatalogEntry` gift info. The legacy `featured` / `daily` / `curated_bundles` lists stay for the portal.
- **Daily auto-rotation:** when no snapshot exists for the current UTC day, the shop rotates itself from the local parsed catalog (`cache/cosmetics/metadata_index.json`), released items only. The rotation is deterministic per day and falls back to a bundled released pool on a fresh checkout.
- **Bundle pricing:** owned items are deducted from bundle prices, fully owned offers show as owned and cannot be gifted, and Unlock All marks every offer as owned.
- **Snapshot purchase:** `PurchaseCatalogEntry` resolves snapshot offer IDs as well as the legacy ShopAI offers and keeps the same price check, wallet cap and Unlock All rules.

### 2. Full Lobby-Tab Parity

- **Passes (4):** Infinite Battle Pass (200 levels, 950 V-Bucks premium), OG Pass, LEGO Pass and Festival Pass (100 levels each). The backend tracks XP per pass, levels, premium unlock, tier skips (150 V-Bucks each) and claimed tiers. Endpoints: `GET /api/projectr/passes`, `POST /api/projectr/passes/claim`, `/passes/skip`, `/passes/premium`; MCP `ClaimCollectedRewards` claims every unlocked tier.
- **SpriteDeck:** 10 Sprites with variants, mastery (`uncollected` / `collected` / `fully_mastered`) and Infinite elimination milestones (1 to 2500, 50 Battle Stars each). Endpoints: `GET/POST /api/projectr/spritedeck` and `POST /api/projectr/spritedeck/eliminations`; Infinite Royale match rewards also count eliminations.
- **Quests:** `GET /api/projectr/quests`, `POST /api/projectr/quests/claim`, and real MCP handlers for `ClaimQuestReward` and `ClientQuestLogin`. Three new quests cover Infinite Royale, Compete and SpriteDeck.
- **Compete, Career & Leaderboards:** `GET /api/projectr/compete`, `POST /api/projectr/compete/score` (Ranked Cup, Cash Cup, FNCS Major), `GET /api/projectr/career`, `POST /api/projectr/career/replay`, `GET /statsproxy/api/statsv2/account/:account_id`, `GET /events/api/v1/events/Fortnite/data/:account_id` and `GET /fortnite/api/game/v2/leaderboards/:account_id`.
- **Play & Discover, Search & Library:** `POST /discovery/api/v2/discovery/surface` and `GET/POST /api/v1/discovery/surface/:account_id` return By Epic, Vaulted Originals and Custom Islands rows. Favorites and recently played items live at `GET/POST /favorites/api/v1/:account_id/favorites` and are included in `GET /api/projectr/lobby`, the 8-tab lobby overview.
- **Portal Lobby Tabs UI:** the **Lobby Tabs** tab (`src/components/LobbyTabsPanel.tsx`) shows all 8 lobby tabs plus Arena 1v1. It can claim pass tiers, skip tiers and unlock premium passes; claim quests; collect Sprites, change variants, set mastery and count Infinite eliminations; submit Compete scores and view event leaderboards; view Career stats and index replays; browse Play & Discover rows and toggle favorites; search Library favorites and recently played items; save LEGO world JSON; submit Festival scores; and edit Arena 1v1 settings.
- **Portal V-Bucks Tab & Free Packs:** the **V-Bucks** tab in Locker & Stats sells free V-Bucks packs (1,000 / 2,800 / 5,000 / 13,500), money packs (Starter, Level Up, Quest) and Fortnite Crew. Each card keeps the original live price struck through and buys for free. Buying adds V-Bucks, releases cosmetics and Battle Pass levels; Crew unlocks every Battle Pass premium. The live storefront has matching `V-Bucks`, `Crew` and `Packs` sections with `regularPrice` kept and `finalPrice` 0, so in-game purchases cost 0 V-Bucks (wallet cap 250,000). `POST /api/vault/packs/buy` updates the portal vault and forwards V-Bucks, granted templates, pass levels and premium to `POST /api/projectr/portal/sync`.
- **Portal proxy:** `server.ts` forwards the new backend endpoints to `PROJECTR_BACKEND_HTTP` (default `127.0.0.1:3551`): `/api/projectr/lobby`, `/passes`, `/spritedeck`, `/quests`, `/compete`, `/career`, `/lego/world`, `/festival`, `/arena/settings`, `/friends`, `/social/*`, plus `/api/v1/discovery/surface/*`, `/favorites/api/v1/*`, `/statsproxy/*`, `/events/api/*`, `/fortnite/api/game/v2/leaderboards/*` and `/discovery/api/v2/discovery/surface`.
- **LEGO Fortnite & Festival persistence:** `GET/POST /api/projectr/lego/world` stores Odyssey and Brick Life world state; `GET/POST /api/projectr/festival` stores Main Stage, Jam Stage and Battle Stage scores, best score per song and instrument plays. Both persist in the vault and in the `athena` profile attributes.
- **Infinite Royale playlist:** `Playlist_InfiniteRoyale` is now a first-class playlist with aliases `infinite` and `infiniteroyale`.

### 3. 1v1 Arena Auto-Reset

- **Settings API:** `GET/POST /api/projectr/arena/settings` stores `autoResetSeconds`, `buildReset`, `resetOnElimination`, `unlimitedMats`, `unlimitedAmmo` and `loadout`, and writes `ProjectR_Data/arena_1v1_settings.json` for the gameserver. `GET /api/v1/islands/:mnemonic/arena` returns arena settings for a Creative island; island saves with an `arena` block persist them too.
- **Gameserver (`arena_1v1.cpp/.hpp`):** `Arena1v1Manager` reads the settings file, resets builds and the loadout on elimination or when the timer runs out, applies unlimited mats/ammo flags through reflection, and reports `ARENA` and `ARENA_RESETS` in the UDP `STATUS` line. The UDP `ARENA_ELIM` command counts an elimination.

### 4. Released Cosmetics Only — Every Mode

- **Locker & vault:** unreleased, TBD, placeholder and dev-only items are blocked in the locker catalog, `athena.json` export, locker check imports, Unlock All grants, portal vault grants and equips, and lobby-bot catalogs. The checker, portal vault and lobby-bot loader all share the same TBD/dev/placeholder token checks, so those items cannot appear even if an old save contains them.

### 5. Friends List, Presence & Equipped Cosmetic Icons

- **Backend social graph (`project-r-backend/src/friends.rs`):** per-vault friend graph stored in vault metadata key `social_graph_json` (SQLite `ProjectR_Data` store): friends, incoming/outgoing requests, blocked, favorites, recent players and display names. Presence is in memory (online 120 s heartbeat, in-match 1800 s) and never leaves your machine or LAN.
- **Fortnite friends API (real data):** `GET /friends/api/v1/:account_id/summary` (rich friend profiles), `GET /friends/api/public/friends/:account_id`, `/blocklist/:account_id`, `/list/fortnite/:account_id/recentPlayers`, `POST /friends/api/v1/:account_id/friends/:friend_id` (add), `POST .../friends/:friend_id/accept`, `DELETE .../friends/:friend_id` (remove), `POST|DELETE .../block/:friend_id`, `GET|POST .../settings`.
- **Each friend profile includes:** `displayName`, `online`, `status` (`online` / `in_lobby` / `in_match` / `offline`), `playlistId`, `matchId`, `accountLevel`, `passLevel`, Infinite Royale level, and `stats` (`wins`, `lifetimeWins`, `eliminations`, `matchesPlayed`, `kdRatio`, `winRatePercent`, `crownWins`, `rankedDivision`, `competePoints`).
- **Equipped cosmetic icons:** `cosmetics` holds the equipped Character, Backpack, Pickaxe, Glider, Contrail, Dance (emote), Wrap, Music Pack, Loading Screen, Kicks (Shoes), Vehicle, Instrument, Jam Track and Sidekick with name, template ID and PNG URLs: local `/api/assets/png/{category}/{id}` first, then the official fortnite.gg / fortnite-api / manifest PNG as fallback. `avatarUrl` / `iconUrl` is the Character outfit icon. Banner icon and color are included.
- **XMPP:** client roster IQ (`jabber:iq:roster`) lists friends, login and presence refresh fan out directed friend presence stanzas (with `Properties.playlist`, `Properties.bIsPlaying`), friend chat messages relay to the local friend account, and disconnect sends unavailable presence.
- **Portal API:** `GET /api/projectr/friends?account_id=` (self + friends + incoming + outgoing + blocked + recent + online count), `GET /api/projectr/social/profile/:account_id`, `POST /api/projectr/social/{request,accept,decline,remove,block,unblock,favorite,presence}`. The portal serves same-origin `/api/social/*` and proxies to the local backend (`PROJECTR_BACKEND_HTTP`, default `127.0.0.1:3551`).
- **Portal UI (`src/components/FriendsPanel.tsx`, tab "Friends & Party"):** add by account ID or display name, accept/decline/cancel requests, friend cards with avatar, online dot, status, mini stats and equipped cosmetic icons, full profile drawer with stats grid and every equipped cosmetic icon + name, favorite, remove, block/unblock, recent players, copy account ID, 6 s poll and 30 s online heartbeat.
- **Presence hooks:** OAuth token, friends poll, matchmaking ticket, playlist select, party create/join, session join (`in_match` with `matchId`), and match reward clears back to online.
- **Limits:** the friends list is local/private-LAN only. Every player must use the same backend host (set `lan_host_ip` / point clients at the host). There is no live Epic friends service and no live crossplay.

### 6. Normal Gameplay by Default — Unlimited Mats/Ammo Only in Creative

- Arena 1v1 default settings are now `unlimitedMats:false` and `unlimitedAmmo:false` (`lobby.rs default_arena_settings`, `arena_payload` fallbacks, C++ `Arena1v1Settings` defaults). Players can still opt in per arena settings.
- Creative islands keep their own `infinite_resources` / `infinite_ammo` Minigame Settings (default on) through `CreativeMinigameController`. All other modes use normal ammo and materials.

---

<a id="platform-and-hardware-support"></a>

## 🖥️ Platform & Hardware Support

Project R runs on every platform and hardware class below. Desktop targets run the portal + local backend natively. Consoles connect to your host machine over your private LAN through the LAN Bridge.

### Supported platforms

| # | Platform | `target_device` | Launcher artifact | How it runs | LAN Bridge |
| --- | --- | --- | --- | --- | --- |
| 1 | **Windows Desktop (x64)** | `windows_desktop` | `ProjectR-Windows-x64.zip` | Direct local DX12 / DX11 playback on `127.0.0.1` with `ProjectR_Hook.dll` + `ProjectR_GS.dll` | No |
| 2 | **Gaming Laptop (144Hz–240Hz DX12)** | `gaming_laptop` | `ProjectR-Windows-x64.zip` | 1080p borderless high-refresh profile, VSync off, discrete GPU / MUX | No |
| 3 | **Windows Handheld (ROG Ally / Legion Go / MSI Claw)** | `handheld_windows` | `ProjectR-Windows-x64.zip` | 720p DX11 ES3.1 Performance Mode, gamepad mode, VRR uncapped pacing | No |
| 4 | **Linux Desktop (Ubuntu / Fedora / Arch)** | `linux_desktop` | `ProjectR-Linux-x64.tar.gz` | Native Linux `ProjectR-Backend`, `ProjectR-Launcher`, `ProjectR-Bot` + Win64 client through Proton / Wine / Lutris | No |
| 5 | **Steam Deck / Linux Handheld (SteamOS / Bazzite)** | `handheld_linux` | `ProjectR-Linux-x64.tar.gz` | Native Linux binaries + 1280×720 60 FPS preset + SteamOS controller through Proton | No |
| 6 | **Chromebook (ChromeOS Linux / Crostini)** | `chromebook` | `ProjectR-Linux-x64.tar.gz` | Native Linux portal + backend inside the Crostini Debian container; GPU via Crostini GPU flag; Win64 client via Wine / Box64 | No |
| 7 | **Mac (Apple Silicon M1–M6+ & Intel macOS)** | `mac_apple` | `ProjectR-macOS-Universal.tar.gz` | Native Universal macOS portal / backend / launcher; Fortnite macOS builds natively or Win64 via CrossOver / Whisky / Game Porting Toolkit | No |
| 8 | **Xbox Dev Mode (Series X\|S / Xbox One)** | `xbox_dev_mode` | LAN Bridge + `DefaultEngine.ini` | UWP/GDK sideload through Xbox Device Portal; console talks to your host over private LAN | **Yes** |
| 9 | **Jailbroken PS5 (etaHEN / kstuff + Itemzflow)** | `ps5_jailbroken` | Loose folder + Itemzflow (no `.pkg`) | Unpacked decrypted folder over FTP or exFAT USB; PS5 talks to your host over private LAN | **Yes** |

**Portal and lobby bots on any OS:** The portal (`server.ts`) and its built-in lobby-bot engine run anywhere Node.js 20+ (or Bun) runs: Windows, macOS, Linux, Steam Deck and Chromebook Crostini. You do not need Rust or the backend to use the portal, the Locker, Dataminer Studio or lobby bots.

### Adaptive hardware tiers

Project R detects your hardware and picks a safe scanning and display profile automatically. You can see the live tier in the portal under **Dataminer Studio → Hardware**.

| Tier | Detected when | What Project R applies |
| --- | --- | --- |
| **Low-Spec** | Fewer than 4 CPU cores, or 8 GB RAM or less (portal check) | 256 MB bounded streaming chunk reader for `.pak`/`.utoc`; 720p DX11 ES3.1 Performance Mode on handhelds and Steam Deck; lighter display presets |
| **Mid-Range** | 4–15 CPU cores and more than 8 GB RAM | Parallel container indexing (Rayon); 1080p high-refresh profile on gaming laptops; full Locker V4, ShopAI, STW PL 145 and 0–99 AI Bot Fill |
| **Workstation** | 16+ CPU cores and 24 GB+ RAM (portal check; Rust scanner uses 16+ cores) | High-throughput memory-mapped (`mmap`) container scanning with up to 4 GB buffers; maximum scan speed |

Every target also gets a device-specific config export from the launcher (**Export Device Config**): `DefaultEngine.ini`, `GameUserSettings.ini` and the `[platform]` block for `ProjectR.toml`.

---

## 🚀 Quick Start Tutorials

### Tutorial 1 — Run the Portal Only (Fastest)

Use this path to run the web portal, portal sync, Dataminer Studio, the Discord bot and lobby bots. No Rust toolchain and no separate backend process are needed.

**Requirements:** Node.js 20+ (Node 24 recommended) or Bun, plus npm/bun. Git is optional.

```bash
# 1. Go to the project folder
cd Project-Rv1-1.0

# 2. Install dependencies (pick one)
npm install
# or: bun install

# 3. Optional: copy the example config and fill in Discord keys
cp .env.example .env

# 4. Start the portal (port 3000)
npm run dev
# or: bun run dev
```

Open `http://localhost:3000` in your browser. The portal is ready when the terminal prints `Project R Discord Portal listening on http://127.0.0.1:3000`.

- **Production build (optional):** `npm run build` then `NODE_ENV=production npm start`.
- **Custom port or host:** set `PORT=3000` and `HOST=0.0.0.0` in `.env`.
- **Windows PowerShell:** the same commands work. Set secrets with `$env:DISCORD_BOT_TOKEN = "..."` before starting if you do not use `.env`.

---

### Tutorial 2 — Lobby Bots Online Without the Backend

The portal now includes a built-in lobby-bot engine (`server/lobbyBotsLocal.ts`). It serves the same `/api/lobby-bots` API, ships a same-origin WebSocket (`/ws/lobby-bots`), and stores data in `ProjectR_Data/portal_lobby_bots.json`.

**Which engine runs?** Controlled by `PROJECTR_LOBBY_BOT_MODE`:

| Value | Behavior |
| --- | --- |
| `auto` (default) | Uses the Rust backend (`127.0.0.1:3553`) when it is running. If it is not reachable, uses the portal's built-in engine automatically. Same API, no errors. |
| `local` | Always uses the portal's built-in engine, even if the Rust backend is running. |
| `backend` | Uses only the Rust backend. Returns an error if the backend is down. |

**Steps to get bots online with only the portal:**

1. Start the portal (Tutorial 1). Do **not** start `ProjectR-Backend`.
2. Open the portal and select the **Lobby Bots** tab. The badge shows **Portal built-in** and the Engine line shows `portal built-in (no backend needed)`.
3. Press **Spawn Instant Virtual Bot** (or **Spawn Bot**). The bot goes online at once in state `IdleInLobby`. No account login is needed.
4. Use the bot card to change outfit, back bling, pickaxe, emote, kicks, wrap, level, crown wins, platform badge and automation mode. Search the cosmetic catalog by name or paste a template ID.
5. Join a local party with **Join Local Party**, then use **Ready**, **Unready**, **Leave Party**, **Kick**, **Promote**, or test auto behaviors with **Party invite**, **Friend request**, **Match launch** and **Randomize Flex**.
6. Chat with the bot in **Party Chat (local)**. Try `!help`, `!skin Midas`, `!emote EID_Floss`, `!level 250`, `!platform PS5`, `!ready`.
7. Save your look with **Save JSON as preset**, then spawn new bots with that preset.

**Discord without the backend:** with `DISCORD_BOT_TOKEN` set in `.env`, the same engine answers `/bot spawn mode:virtual name:Helper`, `/bot status`, `/bot skin query:Midas`, `/bot emote query:Floss`, `/bot party action:ready`, `/bot chat message:!help` and the bot buttons (`Ready Up`, `Stop Emote`, `Randomize Flex`, `Leave Party`).

**HTTP API without the backend:** the API is the same as the backend. Example with curl:

```bash
# Fleet snapshot
curl http://127.0.0.1:3000/api/lobby-bots

# Search the catalog
curl "http://127.0.0.1:3000/api/lobby-bots/catalog?category=outfits&q=midas&limit=5"

# Spawn a virtual bot
curl -X POST http://127.0.0.1:3000/api/lobby-bots/spawn \
  -H "Content-Type: application/json" \
  -d '{"mode":"virtual","display_name":"Helper"}'

# Change cosmetics (use the bot id from the spawn response)
curl -X PATCH http://127.0.0.1:3000/api/lobby-bots/<BOT_ID>/cosmetics \
  -H "Content-Type: application/json" -d '{"outfit":"Midas","emote":"EID_Floss"}'

# Party chat command
curl -X POST http://127.0.0.1:3000/api/lobby-bots/<BOT_ID>/chat \
  -H "Content-Type: application/json" -d '{"message":"!level 333"}'
```

PowerShell users can use `Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/api/lobby-bots/spawn -ContentType application/json -Body '{"mode":"virtual","display_name":"Helper"}'`.

**What the built-in engine stores:**

| File | What it holds |
| --- | --- |
| `ProjectR_Data/portal_lobby_bots.json` | Bots, local parties, friends, presets, activity feed and encrypted vault entries |
| `ProjectR_Data/portal_lobby_bots.key` | Auto-generated 32-byte vault key (used when `LOBBY_BOT_VAULT_KEY` is not set) |

**Linked device-auth vault without the backend:** open **Link Epic Device Auth**, paste a secondary account's `account_id`, `device_id` and `secret`, and press **Link & Encrypt**. The portal encrypts `device_id` and `secret` with AES-256-GCM and never shows them again. If `LOBBY_BOT_EPIC_CLIENT_ID` and `LOBBY_BOT_EPIC_CLIENT_SECRET` are set, the portal validates the grant once with Epic's OAuth token endpoint. Without those variables, the portal still stores the entry encrypted after a format check.

**Limits of the built-in engine:** bots are online in the portal, the local party engine, Discord and the API. They do not connect to Epic's live XMPP, live parties or live matchmaking, and they do not appear as retail Fortnite friends. To push bot presence to the local XMPP bridge (`:3552`), run the optional Rust backend (Tutorial 3); the portal switches to it automatically when it is reachable.

---

### Tutorial 3 — Optional Rust Backend

Run the backend when you want the full local game server stack: HTTP game APIs (`:3551`), the local XMPP bridge (`:3552`), the admin API (`:3553`), the `redb` account vaults and XMPP presence for lobby bots.

**Requirements:** Rust toolchain (rustup). Python 3 is only needed for the patch watcher.

```bash
# 1. Build the backend (debug is fine for local testing)
cargo build -p project-r-backend
# Release build:
cargo build --release -p project-r-backend

# 2. Optional config: copy the template and edit your host LAN IP / mode
cp ProjectR.example.toml ProjectR.toml

# 3. Load secrets from .env and start the backend
set -a; . ./.env; set +a
unset HOST PORT
./target/debug/ProjectR-Backend
# Windows: .\target\debug\ProjectR-Backend.exe
```

The backend is up when ports `3551`, `3552` and `3553` listen on `127.0.0.1`. Use `set -a; . ./.env; set +a` on Linux/macOS so `PROJECTR_ADMIN_SECRET`, `LOBBY_BOT_VAULT_KEY` and `LOBBY_BOT_EPIC_*` reach the process. On Windows PowerShell, set them with `$env:NAME = "value"`.

**Checklist:**

1. Set the same `PROJECTR_ADMIN_SECRET` for the portal and the backend so the portal proxy can call the admin API.
2. Set `LOBBY_BOT_VAULT_KEY` to 64 hex characters (for example `openssl rand -hex 32`) to unlock the backend vault. Without it, the backend vault stays locked.
3. Start the portal too (Tutorial 1). With `PROJECTR_LOBBY_BOT_MODE=auto`, the **Lobby Bots** tab now shows **Local backend** and the Engine line shows `Rust backend`.
4. Keep both processes running while you play. The backend writes `ProjectR_Data/offline_vault.redb` or `online_vault.redb` (based on `mode`) and `ProjectR_Data/lobby_bots.sqlite`.

**Backend environment variables:**

- `LOBBY_BOT_VAULT_KEY` — 32 random bytes as 64 hex characters (`openssl rand -hex 32`) or base64. It unlocks the AES-256-GCM vault. Without it, vault linking stays locked.
- `LOBBY_BOT_EPIC_CLIENT_ID` / `LOBBY_BOT_EPIC_CLIENT_SECRET` — optional OAuth client that allows the `device_auth` grant. The backend calls Epic's standard token endpoint once to validate a linked account and never stores the token.
- `PROJECTR_ADMIN_SECRET` — optional shared secret for the loopback admin API. Set the same value for the backend and the portal so the proxy sends `X-ProjectR-Admin-Secret`.

---

### Tutorial 4 — Discord Bot and Slash Commands

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and create an application.
2. Open **Bot**, press **Reset Token** and copy the token. Enable the **Message Content** intent if your server needs it.
3. Open **OAuth2** and copy the **Client ID** and **Client Secret** (needed for portal sign-in).
4. Put the values in `.env` (never commit this file):

```env
DISCORD_BOT_TOKEN="your-bot-token"
DISCORD_CLIENT_ID="your-client-id"
DISCORD_CLIENT_SECRET="your-client-secret"
DISCORD_OWNER_ID="your-discord-user-id"
```

5. Restart the portal (`npm run dev`). The portal starts the bot gateway and syncs the slash commands automatically when the token and client ID are valid. The bot is online when `GET /api/bot/config` shows `gatewayStatus.enabled: true` and `gatewayStatus.connected: true`.
6. Invite the bot to your server with the **Install Link** on the portal, or use the Discord OAuth2 URL Generator with the `bot` and `applications.commands` scopes.
7. In Discord, try `/status`, `/stats`, `/shop`, `/locker`, `/season version:44.10`, `/preset id:preset_1`, `/dataminer` and `/bot status`.
8. `/bot` commands run against the local lobby-bot engine (portal built-in or the optional Rust backend). Start with `/bot spawn mode:virtual name:Helper`, then `/bot skin query:Midas`, `/bot emote query:Floss`, `/bot style level:250 crowns:10 platform:PS5`, `/bot party action:ready`, `/bot mode mode:stay_in_match`, `/bot whitelist action:add username:friend`, `/bot chat message:!help`.

> The portal's Discord bot needs outbound HTTPS/WSS to `discord.com`. It does not need the Rust backend. The separate desktop `ProjectR-Bot` binary (Rust) is optional and uses the same token.

---

## 🎯 Platform Tutorials (All 9 Targets)

Pick your device below. Every target runs offline on `127.0.0.1` or on your private LAN. No live Epic connection is used.

### 1. Windows Desktop (x64)

**Needs:** Windows 10/11 x64, an archived Fortnite build (`OT1 – v44.10+`) with `FortniteClient-Win64-Shipping.exe`, `ProjectR-Windows-x64.zip` from the build workflow.

1. Download `ProjectR-Windows-x64.zip` from GitHub Actions and extract everything into `C:\ProjectR\`.
2. Keep your archived Fortnite build folder ready.
3. Right-click `ProjectR-Launcher.exe` → **Run as Administrator**, browse to your Fortnite folder and click **Auto-Detect Version**.
4. Select **Windows Desktop (x64)** in Play & Setup, choose your playlist and AI Bots (0–99), then click **Prepare & Clone Client** once.
5. Click **Play Offline Session** (loopback) or start the portal with `npm run dev` for the web dashboard, Discord and lobby bots.

```powershell
# Optional launcher self-check
.\ProjectR-Launcher.exe --e2e-test --mock-verify
```

### 2. Gaming Laptop (144Hz–240Hz DX12)

1. Plug in AC power, switch the laptop to Performance/Turbo mode, and enable the discrete GPU / MUX switch if your laptop has one.
2. Extract `ProjectR-Windows-x64.zip` to `C:\ProjectR\` and run `ProjectR-Launcher.exe` as Administrator.
3. Select **Gaming Laptop (144Hz–240Hz DX12)** in Play & Setup. This applies a 1080p borderless DX12 profile with VSync off.
4. Click **Prepare & Clone Client**, then **Play Offline Session**.
5. Optional: in Windows **Settings → System → Display → Graphics**, set `ProjectRClient-Win64-Shipping.exe` to **High Performance** GPU.

### 3. Windows Handheld (ROG Ally / Legion Go / MSI Claw)

1. Set TDP to 15–25 W and switch the control mode to **Gamepad**.
2. Extract `ProjectR-Windows-x64.zip`, open `ProjectR-Launcher.exe` and choose **Windows Handheld**.
3. Click **Prepare & Clone Client**. The launcher writes a 720p DX11 ES3.1 Performance Mode `GameUserSettings.ini` with VRR uncapped sync.
4. Click **Play Offline Session**. For the dashboard and lobby bots, open the portal in the handheld's browser at `http://localhost:3000` (or your host's LAN IP).

### 4. Linux Desktop (Ubuntu / Fedora / Arch / Proton)

**Needs:** an x64 Linux desktop, `ProjectR-Linux-x64.tar.gz`, Steam with Proton or Lutris/Heroic.

1. Download `ProjectR-Linux-x64.tar.gz`, extract it into `~/Applications/ProjectR/` and run `chmod +x ProjectR-*`.
2. Start the portal (Tutorial 1 with Node) and/or the backend: `./ProjectR-Backend &` so HTTP `:3551` and XMPP `:3552` listen on `127.0.0.1`.
3. Open `./ProjectR-Launcher`, select **Linux Desktop**, click **Export Device Config**, and copy the generated `DefaultEngine.ini` to `FortniteGame/Config/DefaultEngine.ini` in your Fortnite build.
4. Add `FortniteClient-Win64-Shipping.exe` to Steam with Proton Experimental / GE-Proton (or Lutris) and paste the launch options below.
5. Press **Play** in Steam.

```bash
chmod +x ProjectR-Launcher ProjectR-Backend ProjectR-Bot
./ProjectR-Backend &
# Launch options for FortniteClient-Win64-Shipping.exe:
-AUTH_LOGIN=ProjectRUser@projectr.local -AUTH_PASSWORD=projectr_offline -AUTH_TYPE=epic -epicapp=Fortnite -epicenv=Prod -epicportal -skippatchcheck -nossl -NOSSLPINNING
```

### 5. Steam Deck / Linux Handheld (SteamOS / Bazzite)

1. Switch the Steam Deck to **Desktop Mode**, extract `ProjectR-Linux-x64.tar.gz` to `~/ProjectR/`, and run `chmod +x ~/ProjectR/ProjectR-*`.
2. Open `./ProjectR-Launcher`, pick **Steam Deck / Linux Handheld** and click **Export Device Config**. This creates a 1280×720 60 FPS preset plus `DefaultEngine.ini`.
3. Copy `DefaultEngine.ini` into `FortniteGame/Config/DefaultEngine.ini` inside your Fortnite build folder.
4. Add `FortniteClient-Win64-Shipping.exe` as a Non-Steam Game, set Proton Experimental and the launch options below, and start `./ProjectR-Backend`.
5. Optional: run the portal on the Deck for lobby bots: install Node 20+, then `npm install && npm run dev`, and open `http://localhost:3000` in the browser.
6. Return to **Gaming Mode** and launch the game from your library.

```bash
chmod +x ~/ProjectR/ProjectR-*
~/ProjectR/ProjectR-Backend &
# Non-Steam Game launch options:
-AUTH_LOGIN=ProjectRUser@projectr.local -AUTH_PASSWORD=projectr_offline -AUTH_TYPE=epic -epicapp=Fortnite -epicenv=Prod -epicportal -skippatchcheck -nossl -NOSSLPINNING
```

### 6. Chromebook (ChromeOS Linux / Crostini)

1. Open **ChromeOS Settings → About ChromeOS → Developers → Linux development environment** and turn it on (Crostini).
2. Enable GPU acceleration: open `chrome://flags/#crostini-gpu-support`, set it to **Enabled**, and restart the Chromebook.
3. Install the portal dependencies inside the Linux terminal. Node 20+ is enough for the portal, lobby bots, Discord bot and Dataminer Studio:

```bash
sudo apt update && sudo apt install -y libssl-dev wine curl
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
cd ~/Project-Rv1-1.0 && npm install && npm run dev
```

4. Open `http://localhost:3000` in Chrome. The portal, Locker, Dataminer Studio and lobby bots work here without Rust. Spawn bots from the **Lobby Bots** tab.
5. For the game client, copy `ProjectR-Linux-x64.tar.gz` into **Linux files**, extract it, run `chmod +x ~/ProjectR/ProjectR-*`, start `~/ProjectR/ProjectR-Backend &`, and run your local Fortnite build through Wine / Box64 (or a side-by-side Android build) pointing at `127.0.0.1:3551`.
6. Optional: open `./ProjectR-Launcher`, pick **Chromebook** and export its device config.

> Tip: Chromebooks with ARM64 CPUs need Box64/FEX for x86_64 binaries. The portal itself is JavaScript and runs natively on every Chromebook.

### 7. Mac (Apple Silicon & Intel)

1. Extract `ProjectR-macOS-Universal.tar.gz` to `~/Applications/ProjectR/`.
2. Clear the Gatekeeper quarantine and make the binaries executable:

```bash
xattr -cr ~/Applications/ProjectR
chmod +x ~/Applications/ProjectR/ProjectR-*
```

3. Run `./ProjectR-Launcher`, select **Mac (Apple M1–M6+ & Intel macOS)**, click **Export Device Config**, then **Play Offline Session**.
4. Copy `DefaultEngine.ini` into `FortniteGame/Config/DefaultEngine.ini` in your Fortnite build.
5. Run a macOS Fortnite build natively, or open `FortniteClient-Win64-Shipping.exe` in CrossOver / Whisky / Game Porting Toolkit (enable D3DMetal + MSync) with the offline launch flags from Platform 4.
6. For the portal and lobby bots on Mac, run `npm install && npm run dev` in the project folder and open `http://localhost:3000`.

### 8. Xbox Dev Mode (Series X|S / Xbox One)

**Needs:** Xbox Developer Mode, a UWP/GDK Fortnite build, host machine on the same Wi-Fi/LAN.

1. Switch your Xbox to **Developer Mode** and open the Remote Access portal in a browser (`https://<XBOX_IP>:11443`).
2. On your host PC/Mac/Linux machine, find your private LAN IPv4 address (for example `192.168.1.50`).
3. Open the portal or launcher, select **Xbox Dev Mode**, enter the host LAN IP, and click **Export Device Config**. This sets `lan_bridge_enabled = true` and `lan_host_ip` in the `[platform]` block and writes `DefaultEngine.ini`.
4. Put the generated `DefaultEngine.ini` into `FortniteGame/Config/` of your UWP/GDK build and install the build through Xbox Device Portal.
5. On the host, allow ports `3551/tcp` and `3552/tcp` through the firewall and start the backend (`./ProjectR-Backend` or `ProjectR-Backend.exe`) or **Play Offline Session** from the launcher.
6. Launch Fortnite on the Xbox. It connects to your host over the private LAN. No live Epic service is used.

### 9. Jailbroken PS5 (etaHEN / kstuff + Itemzflow)

**Needs:** PS5 with etaHEN + kstuff enabled, Itemzflow, an unpacked decrypted Fortnite game folder, host machine on the same LAN.

> Do not build or install a `.pkg` from a native PS5 dump (`CE-100028-1` / license errors). Use the loose folder method.

1. On your PS5, verify that **etaHEN** and **kstuff** are enabled in the etaHEN Toolbox.
2. On your host PC/Mac/Linux machine, select **Jailbroken PS5**, enter your host LAN IP, click **Export Device Config**, and start the backend or **Play Offline Session**. Allow ports `3551/tcp` and `3552/tcp` on the host firewall.
3. Copy the unpacked decrypted game folder (no `.pkg`) over FTP (`:1337` / `:2121`) to `/data/games/ProjectR/`, or to an exFAT USB drive at `/mnt/usb0/ProjectR/`.
4. Copy `DefaultEngine.ini` into `FortniteGame/Saved/Config/PS5/` and `FortniteGame/Config/`.
5. Open **Itemzflow → Scan Path → Change App Type (PS5 App) → Launch**.

---

## 🧩 Feature Tutorials

### Tutorial — Portal Sync

Four creator toggles are shared by the web site, the launcher, the Rust backend, the hook and the gameserver:

| Toggle | `portal_vault.json` key | Where it applies |
| --- | --- | --- |
| Disable Marks (Clean HUD) | `disableMarks` | Gameserver reflection on the local player (`bShowPlayerMarks` / `bShowMarks` / `bShowDevMarks`, best effort) |
| Classic Emote Wheel | `classicEmoteWheel` | Gameserver reflection on the local controller (`bUseClassicEmoteWheel` / `SetUseClassicEmoteWheel`, best effort) |
| Victory Crowns | `victoryCrowns` (0–99999) | Backend profile `athena.stats.attributes.crown_wins` + `common_core.stats.attributes.victory_crowns`; gameserver reflection (`crown_wins` / `SetVictoryCrowns`) |
| Ranked Rank | `rankedRank` (max 32 chars) | Backend profile `ranked_rank` / `ranked_tier`; gameserver reflection (`ranked_placement` / `SetRankedTier`, best effort) |

**1. Configure via the Web Portal**

1. Start the portal (`npm run dev`) and open the **Portal Sync** tab.
2. Toggle **Progression Mode** vs **Unlock All**, set V-Bucks, pick a preset, choose a build version (`OT1 – v44.10`) and set the four creator toggles.
3. Press Save. The portal writes `ProjectR_Data/portal_vault.json` and forwards the toggles to the local backend with `POST /api/projectr/portal/sync` (best effort). Without the backend, the portal still stores your vault and shows the JSON to copy.

**2. Configure via the Launcher**

1. Open the desktop **ProjectR-Launcher → Portal & Hybrid Sync** tab.
2. **Pull from Portal** reads `/api/vault` (fallback: `ProjectR_Data/portal_vault.json`). **Push to Portal** posts the same toggles to the web portal.
3. **Sync to Local Backend** writes `portal_vault.json`, posts the four toggles to `POST /api/projectr/portal/sync`, and syncs mode, V-Bucks, season and equipped items.
4. At launch the launcher passes `PROJECTR_PORTAL_SYNC_JSON` to the client process.

**3. Backend, Hook and Gameserver**

- **Rust backend (`ProjectR-Backend`):** stores the toggles in `AccountVault.portal_sync` (redb), writes them into the `athena` / `common_core` profile attributes served by `QueryProfile`, and exposes `GET`/`POST /api/projectr/portal/sync` (POST requires `X-ProjectR-Admin-Secret` when `PROJECTR_ADMIN_SECRET` is set).
- **Hook (`ProjectR_Hook.dll`):** reads `PROJECTR_PORTAL_SYNC_JSON` → `ProjectR_Data/portal_vault.json` → defaults and exports `ProjectR_Hook_GetPortalSyncJson` and `ProjectR_Hook_RefreshPortalSync`.
- **Gameserver (`ProjectR_GS.dll`):** reads env → hook export → `portal_vault.json` → defaults at match start and player possession, applies the toggles through UE reflection, and exports `ProjectR_GS_ApplyPortalSync` and `ProjectR_GS_GetPortalSyncReportJson`.

**4. Configure via Discord**

- `/preset id:preset_1` — loads the #1 Rarest Black, Gold & Cosmic preset into the local vault.
- `/launcher-hybrid action:launch` — the launcher opens the local offline session (loopback only).
- `/season version:44.10` — switches the active build version.

---

### Tutorial — Dataminer Studio

1. Start the portal (`npm run dev`) and open the **Dataminer Studio** tab.
2. **Hardware:** check the detected tier and scan strategy (`GET /api/dataminer/hardware/telemetry`). This confirms whether Project R will use streaming, parallel or mmap scanning.
3. **Diff:** view newly indexed cosmetics, weapons and events against `ProjectR_Data/asset_baseline.json`. Export the report:
   - `GET /api/dataminer/diff?format=json`
   - `GET /api/dataminer/diff?format=markdown`
   - `GET /api/dataminer/diff?format=csv`
4. Commit scanned assets to the baseline: `POST /api/dataminer/baseline/commit`.
5. **AES Keys:** paste a 64-hex master key or per-pak GUID keys and press Reload (`POST /api/admin/aes/reload`), or inspect the keyring (`GET /api/admin/aes`). Keys are stored in `config/aes_keyring.json`. You can also drop `config/aes_drop.json` (`main_key`, `dynamic_keys`) and call reload.
6. **Events:** toggle events such as `Event_TheEnd_BlackHole`, `Event_Device_Doomsday`, `Event_Galactus_NexusWar`, `Event_BigBang_Multiverse` or `Event_Winterfest_Blizzard` (`POST /api/dataminer/events/trigger` with `event_name`, `active`, optional `active_playlist_override`). Read current overrides at `GET /api/dataminer/events/discovered`. The gameserver timeline uses these on `/fortnite/api/calendar/v1/timeline`.
7. **Patch watcher (optional):** watch your Paks folder for new seasons and AES key drops:

```bash
python scripts/watch_new_season.py --paks-dir "/path/to/Fortnite/Content/Paks" --backend-url http://127.0.0.1:3000
# One scan and exit:
python scripts/watch_new_season.py --paks-dir "/path/to/Fortnite/Content/Paks" --once
# Verbose diagnostics:
python scripts/watch_new_season.py --paks-dir "/path/to/Fortnite/Content/Paks" --poll-interval 2 -v
```

The watcher works on Windows, macOS and Linux (Python 3.10+, standard library only).

---

### Tutorial — In-Game Showcase Commands

Inside an offline/private match with `ProjectR_GS.dll` loaded, use the in-game chat:

| Command | What it does |
| --- | --- |
| `!give <item>` | Spawns an item through the reflection spawner |
| `!skin <template id>` | Applies an outfit to your local player |
| `!emote <template id>` | Plays an emote on your local player |
| `!event <event name>` | Triggers a calendar event in the local timeline |
| `!freeze` | Freezes the local player or world for staging screenshots |
| `!freecam` | Toggles the free camera |
| `!god` | Toggles god mode on the local player |
| `!dump` | Dumps reflection data for diagnostics |

The showcase engine is SEH-safe and only acts on your local offline/private session. It does not inject bytecode or talk to live UEFN/Epic services.

---

### Tutorial — Offline Single Player vs Online Multiplayer (Private LAN)

1. Open the portal or the launcher's platform settings.
2. Pick a mode:
   - **Offline Single Player** — everything stays on `127.0.0.1`. Uses `offline_vault.redb`.
   - **Online Multiplayer (Private LAN)** — set the host IPv4 (for example `192.168.1.50`). The backend (`:3551`), XMPP bridge (`:3552`) and gameserver UDP (`:7777`) listen for your squad on your LAN. Uses `online_vault.redb`.
3. In `ProjectR.toml`, the same choice is `[project] mode = "offline_single_player"` or `"online_multiplayer"`; for consoles also set `[platform] lan_bridge_enabled = true` and `lan_host_ip = "192.168.1.50"`.
4. Allow the ports on your host firewall: `3551/tcp` (HTTP), `3552/tcp` (XMPP/WS), `3553/tcp` (admin), `7777/udp` (gameserver).
5. Share your LAN IP with your squad and have them point their client/device at it (in the portal or launcher for older builds, or via the exported `DefaultEngine.ini` for consoles).
6. Solo and shared data stay apart in separate `redb` vaults. Both modes work completely offline from Epic.

---

### Tutorial — Save the World Tools

Open the portal (`npm run dev`), then pick **Save the World** in the sidebar (or open `http://localhost:3000/?view=stw`). Each tool has its own direct link:

| Tool | Direct link | What it does |
| --- | --- | --- |
| **Max Inventory & Perks** | `/?view=stw&tab=max` | Applies cross-era STW max: PL 145 / 144 gear, modded 6× perks, Backpack (`<= 240`) and Storage (`<= 160`) fill, 8 survivor squads and Founder heroes. Renders the `1920×1080` PNG summary card. |
| **Armory Collage Checker** | `/?view=stw&tab=armory` | Builds a released-only STW armory collage with real PNG renders, category filters, sorting and a Founders-only toggle. |
| **Founders & Exclusives** | `/?view=stw&tab=exclusives` | Browses the verified retail STW catalog (Founder's Pack tiers, PS+/Xbox/Twitch Prime promos, Starter Packs, Birthday Brigade, Storm King Mythics) and grants bundles to the Locker. |
| **Missions** | `/?view=stw&tab=missions` | Lists Save the World missions from Stonewood through Twine Peaks PL 145 with V-Bucks rewards. |

The **Armory Collage Checker** is also available in **Locker & Stats** (switch the Locker Checker to STW mode). The dev site's three-dot menu links to all four tools.

**STW API endpoints:**

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/projectr/stw/status` | `GET` | Current STW max state, tier/perk mode, PL, counts and isolation lock |
| `/api/projectr/stw/max-inventory` | `POST` | Apply cross-era STW max (`tierMode`, `perkMode`, `includeFounders`, `fillBackpack`, `fillStorage`) |
| `/api/projectr/stw/reset-inventory` | `POST` | Reset STW max state and clear the Online Progression `403` guard |
| `/api/projectr/stw/drop-pack` | `POST` | Fill Backpack (`<= 240` slots) with a preset (`all`, `msk`, `founders`, `traps`) |
| `/api/projectr/stw/summary-card/:accountId.png` | `GET` | Render the composite `1920×1080` PNG summary card |
| `/api/projectr/online-progression/commit` | `POST` | Guarded Online Progression commit (returns `403` while STW max is active) |
| `/api/stw/locker/cache-status`, `/cache-warm`, `/render` | `GET` / `POST` | STW armory icon cache and collage renderer |
| `/api/stw/exclusives/list`, `/inspect/:itemId`, `/grant`, `/max-sandbox`, `/render` | `GET` / `POST` | Verified STW exclusives browser, bundle grants and showcase renderer |

---

### Tutorial — Offline Site & Multiplayer Site

GitHub Pages publishes two static sites, both with the playing hero video (`public/site-media/intro.mp4`) and browser-only helpers:

- **Offline Site (`/offline/`):** for offline players. Solo play on `127.0.0.1`, `offline_vault.redb`, download steps, platform guides, the offline setup builder (`localStorage`), lobby bots without a backend, console commands, showcase PNGs and FAQ. Source: `public/offline/`.
- **Multiplayer Site (`/multiplayer/`):** for online players on a private LAN. Host and join steps, port list (`3551/tcp`, `3552/tcp`, `3553/tcp`, `7777/udp`), the session builder that generates a `ProjectR.toml` snippet and sync JSON, console LAN bridge, lobby bots, Discord bot and FAQ. Source: `public/multiplayer/`. The Pages root (`/`) redirects here.
- **Shared assets:** `public/site-media/` holds the hero video, showcase PNGs, shared CSS and shared JS.
- **Discord linking:** sign-in needs the local portal (`npm run dev` on port 3000). The static pages cannot log in; they save settings in the browser instead.
- **Local preview:** run the portal (`npm run dev`) and open `http://localhost:3000/offline/index.html` or `http://localhost:3000/multiplayer/index.html`.
- **Dev Site (`/devsite/`):** static control page with the playing hero video, Portal Sync preview, showcase PNGs and the three-dot suite menu that deep-links into the local portal (`http://127.0.0.1:3000/?view=...`). Source: `public/devsite/`.
- **Pages build:** `.github/workflows/deploy_pages.yml` copies `public/multiplayer/`, `public/offline/`, `public/devsite/` and `public/site-media/` into the Pages artifact, with a root redirect to `/multiplayer/`. The full portal source and backend stay off GitHub Pages.

---

### Tutorial — Local Emote Path

The gameserver initializes the AbilitySystemComponent (`InitializeAbilitySystem`) before applying a loadout or playing an emote.

- Emotes are sent with the proper UE parameter structs: `ServerPlayEmoteItem(FortItemDefinition* EmoteAsset, float RandomNumber)` and, as a fallback, `PlayEmoteItem(FortItemDefinition* EmoteAsset)`.
- Older code passed the emote asset pointer as the params buffer. UE then read the asset object as the asset pointer and played nothing.
- To test: load an offline/creative session, equip an emote, and trigger it with the showcase command (`!emote <template id>`) or the gameserver test hook.

---

## 🦾 Lobby Bots Reference

`ProjectR-LobbyBot` adds local lobby bots to the portal. **It runs built into the portal by default, so the Rust backend is optional.**

| Piece | Path | What it does |
| --- | --- | --- |
| Portal engine (default) | `server/lobbyBotsLocal.ts` | Built-in virtual bots, local party engine, chat commands, presets, AES-256-GCM vault, REST API and `WS /ws/lobby-bots`. No backend needed |
| Portal API router | `server/lobbyBotsProxy.ts` | Picks the engine (`auto`, `local`, `backend`), serves `/api/lobby-bots/*` and `/api/assets/png/*` (redirects to cached PNGs when the backend is off) |
| Optional backend module | `project-r-backend/src/lobby_bot.rs` | Rust engine with Tokio workers, local XMPP presence (`:3552`), REST API and `WS /ws/lobby-bots` on `:3553` |
| Backend SQLite store | `ProjectR_Data/lobby_bots.sqlite` | Isolated tables `lobby_bots`, `bot_device_auth_vault`, `bot_presets` (+ `lobby_bot_migrations`). Player vaults are never touched |
| Portal store (built-in) | `ProjectR_Data/portal_lobby_bots.json`, `portal_lobby_bots.key` | Built-in engine state: bots, parties, friends, presets, activity and encrypted vault entries |
| Portal page | `src/components/LobbyBotManagerPanel.tsx` | **Lobby Bots** tab: spawn modal, vault drawer, fleet cards, locker and style customizer, JSON presets, party chat |
| Discord commands | `server/lobbyBotDiscord.ts`, `server.ts` | `/bot spawn`, `link`, `unlink`, `stop`, `status`, `skin`, `backbling`, `pickaxe`, `emote`, `kicks`, `style`, `party`, `mode`, `whitelist`, `chat`, plus `[Ready Up]`, `[Stop Emote]`, `[Randomize Flex]`, `[Leave Party]` buttons |

**What bots can do:** spawn virtual accounts (`bot_<short>@projectr.local`) with zero setup; join, ready, unready, promote, kick and leave local parties; auto-accept friend requests and party invites (with whitelist); leave the party at match launch in `bot_lobby` mode; set the private-server playlist and AI fill; change cosmetics by name, bare id or template id; set level, crown wins and platform badge; save and share JSON presets; and answer party chat commands.

**Party chat / whisper commands:** `!skin`, `!emote`, `!stopemote`, `!backpack`, `!pickaxe`, `!kicks`, `!wrap`, `!level`, `!crowns`, `!platform`, `!ready`, `!unready`, `!leave`, `!promote`, `!kick`, `!playlist`, `!preset save|load`, `!help`.

**REST API (`:3553` admin on the backend, or same-origin on the portal as `/api/lobby-bots`):**

- `GET /api/lobby-bots`, `GET /api/lobby-bots/catalog`, `GET|POST /api/lobby-bots/presets`
- `POST /api/lobby-bots/spawn`, `POST /api/lobby-bots/:id/stop`, `POST /api/lobby-bots/:id/resume`, `DELETE /api/lobby-bots/:id`
- `PATCH /api/lobby-bots/:id/cosmetics`, `PATCH /api/lobby-bots/:id/settings`, `POST /api/lobby-bots/:id/party/action`, `POST /api/lobby-bots/:id/events`, `POST /api/lobby-bots/:id/chat`
- `POST /api/lobby-bots/vault/link`, `GET /api/lobby-bots/vault`, `DELETE /api/lobby-bots/vault/:id`
- `GET /ws/lobby-bots` (WebSocket snapshot stream; the portal serves it on the same origin as the portal, e.g. `ws://localhost:3000/ws/lobby-bots`)

**Engine selection:** `PROJECTR_LOBBY_BOT_MODE=auto` (default: Rust backend when reachable, otherwise portal built-in), `local` (always portal built-in), `backend` (Rust backend only).

**How to change bot behavior:** change values live in the **Lobby Bots** tab or with `/bot ...` in Discord. For code changes, edit `server/lobbyBotsLocal.ts` (portal engine) and/or `project-r-backend/src/lobby_bot.rs` (Rust engine), or `src/components/LobbyBotManagerPanel.tsx` (UI).

**Limits:** bots are local only. They exist in the portal engine (or Rust backend), the local party engine and the dashboard. With the Rust backend running they also appear on the local XMPP bridge (`:3552`). Linked device-auth entries are stored encrypted but are never used to connect to Epic's live XMPP or live parties. The offline client has no live friend or party roster service, so bots never show up as retail Fortnite friends.

---

## 🔧 Environment Variables

Set these in `.env` (portal) or export them before starting the backend. Never commit real secrets.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `HOST` / `PORT` | Portal | Bind address and port (default `127.0.0.1:3000`; use `0.0.0.0` for LAN/preview) |
| `PROJECTR_LOBBY_BOT_MODE` | Portal | `auto` (default), `local` (portal built-in only), `backend` (Rust only) |
| `PROJECTR_ADMIN_ADDR` / `PROJECTR_HTTP_ADDR` | Portal | Backend admin/HTTP addresses (default `127.0.0.1:3553` / `127.0.0.1:3551`) |
| `PROJECTR_ADMIN_SECRET` | Portal + backend | Shared secret so the portal proxy can call the backend admin API |
| `PROJECTR_INFINITE_HMAC_SECRET` | Backend + gameserver | Optional HMAC-SHA256 secret for the Infinite Royale handoff. Falls back to `PROJECTR_ADMIN_SECRET`, then to the local fallback string |
| `LOBBY_BOT_VAULT_KEY` | Portal + backend | 32-byte AES-256-GCM vault key (64 hex chars or base64). The portal auto-generates a local key file when unset |
| `LOBBY_BOT_EPIC_CLIENT_ID` / `LOBBY_BOT_EPIC_CLIENT_SECRET` | Portal + backend | Optional OAuth client that allows the `device_auth` grant for vault linking |
| `DISCORD_BOT_TOKEN` | Portal / ProjectR-Bot | Starts the Discord bot gateway and syncs slash commands |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Portal | Discord OAuth2 login, server list and slash command sync |
| `DISCORD_OWNER_ID` | Portal / bot | Discord user ID allowed to run owner-only controls |
| `PROJECTR_DEV_DISCORD_IDS` | Portal | Comma-separated Discord user IDs with dev role parity |
| `APP_URL` | Portal | Public origin for OAuth callbacks |
| `GEMINI_API_KEY` (+ `GEMINI_MODEL_*`, `GEMINI_THINKING_LEVEL`) | Portal | Google AI Studio / Gemini features |
| `PROJECTR_VOICE_SECRET` | Portal | HMAC secret for the local voice relay (`/api/voice/*`, `/ws/voice`) |
| `PROJECTR_AES_KEY` | Backporter | Optional hex AES key for container tools |
| `PROJECTR_BACKEND_URL` | `scripts/watch_new_season.py` | Backend URL for the patch watcher (default `http://127.0.0.1:3000`) |

---

<a id="troubleshooting-guide"></a>

## 🛠️ Troubleshooting

| Problem | Fix |
| --- | --- |
| **Lobby Bots tab says "Engine: offline" or shows an error** | Check the portal is running (`curl http://127.0.0.1:3000/api/lobby-bots`). Use `PROJECTR_LOBBY_BOT_MODE=local` to force the built-in engine. No backend is required. |
| **Lobby bots worked, then disappeared after I started the backend** | `auto` mode switches to the Rust backend when it is reachable (separate store). Stop the backend to return to the built-in bots, or set `PROJECTR_LOBBY_BOT_MODE=local` to always use the portal store. |
| **Discord bot is offline** | Set `DISCORD_BOT_TOKEN` in `.env`, restart the portal, and check `GET /api/bot/config` for `gatewayStatus.enabled: true` and `connected: true`. Check outbound access to `discord.com`. |
| **`/bot` commands fail with 502** | You set `PROJECTR_LOBBY_BOT_MODE=backend` while the backend is down. Change it to `auto` or `local`, or start `ProjectR-Backend`. |
| **Vault is locked on the Rust backend** | Set `LOBBY_BOT_VAULT_KEY` to 64 hex chars (`openssl rand -hex 32`) for the backend process and restart it. The portal's built-in vault unlocks automatically with `portal_lobby_bots.key`. |
| **Cosmetic search is empty** | The built-in engine reads `cache/cosmetics/metadata_index.json`. Restore or sync that cache, or paste a template ID such as `AthenaCharacter:CID_017_Athena_Commando_M` directly. |
| **Cosmetic PNGs do not load** | With the Rust backend off, `/api/assets/png/...` redirects to the cached official PNG URL. Check your internet connection, or start the backend to use its local PNG cache. |
| **`bun install` reports `UnknownLockfileVersion`** | Use `bun install --no-save` or `npm install`. |
| **Portal cannot reach backend admin API** | Set the same `PROJECTR_ADMIN_SECRET` in `.env` for the portal and the backend. Check `PROJECTR_ADMIN_ADDR` matches the backend admin port (`127.0.0.1:3553`). |
| **Console cannot reach the host** | Set `lan_bridge_enabled = true` and `lan_host_ip` to the host's LAN IPv4; allow `3551/tcp` and `3552/tcp` on the host firewall; keep both devices on the same LAN. |
| **PS5 install fails with CE-100028-1** | Do not use a `.pkg`. Use the unpacked loose folder with etaHEN + kstuff + Itemzflow. |
| **Chromebook is slow or has no GPU** | Enable `chrome://flags/#crostini-gpu-support`, restart, and use the 720p low-spec presets. |

---

## 🚫 Scope and Limits (No List)

1. **No hybrid launcher / no live bypass:** There is no `ProjectR-Hybrid-Launcher.exe`, no OpenSSL pinning bypass, and no "kick-bypass" handshake. The desktop launcher is `ProjectR-Launcher`, and it starts offline / loopback / private-LAN sessions.
2. **No live retail crossplay:** Supported platforms connect locally or over your private LAN (see [Platform & Hardware Support](#platform-and-hardware-support)). There is no live Epic XMPP party, no live "Switch 2 / console crossplay", and no live-server traffic splitting. `project-r-hook` redirects Epic/XMPP/EAC hosts to `127.0.0.1` (or your private LAN host) for offline / private sessions only.
3. **No live bytecode injection:** Emotes run through local UE reflection in `ProjectR_GS.dll` (`InitializeAbilitySystem` + `ServerPlayEmoteItem` / `PlayEmoteItem`). There is no synthetic montage bytecode injection, and nothing is sent to Epic's live UEFN servers.
4. **No guarantee on client HUD hooks:** The four toggles are synced end-to-end (site → vault → launcher → backend → hook → gameserver) and the backend profile values are deterministic. The reflection names used for Disable Marks, Classic Emote Wheel and the Ranked display are best effort per game build; the gameserver reports each one in `ProjectR_GS_GetPortalSyncReportJson`.
5. **No pre-built binaries here:** This repository does not ship built `ProjectR-Launcher.exe`, `ProjectR-Backend.exe`, `ProjectR_Hook.dll` or `ProjectR_GS.dll`. Build them with `.github/workflows/build_release.yml` or locally (`cargo build --release`, MSVC `project-r-gameserver.sln`). The portal and its built-in lobby bots need neither — they run with Node.js.
6. **No live Epic lobby bots:** `/bot`, the **Lobby Bots** tab and the REST API run bots locally only. They work with just the portal (built-in engine) or with the optional Rust backend and local XMPP bridge. Linked device-auth entries stay encrypted and are never used to join Epic's live XMPP, live parties or live matchmaking. Nothing changes what live players see, and there is no anti-cheat bypass.
