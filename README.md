# Project R — `V3.0.0`

**Jump back through every era of Fortnite — solo offline or on your private LAN, powered by Rust, C++20, and a Node/React web portal.**

**Links:** [Online Site (GitHub Pages)](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/) · [Discord Server](https://discord.gg/EU5dTS8aTf) · [GitHub Repository](https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0)

> **Discord login:** Discord sign-in runs on the local portal (`npm run dev` on port 3000). The static GitHub Pages site has no backend, so it cannot log in.

![Release](https://img.shields.io/badge/Release-V3.0.0-ff6b35?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Win%20%7C%20Mac%20%7C%20Linux%20%7C%20Chromebook%20%7C%20LAN%20Bridge-10b981?style=for-the-badge)

---

## What's Inside

- **Battle Royale Locker Checker (`server/lockerChecker.ts`, `src/components/LockerCheckerPanel.tsx`):** Generates full released-only PNG locker collages covering Outfits, Back Blings, Pickaxes, Gliders, Contrails, Emotes, **Sprays**, **Emoticons**, **Toys**, Wraps, Kicks, Sidekicks (Companions & Pets), **Vehicles** (Car Bodies, Decals, Wheels, Rocket Boosts, Drift Trails), **Festival Instruments** (Guitars, Basses, Drums, Microphones, Keytars), **Festival Auras**, **Jam Tracks**, LEGO, Fall Guys, Chapter 6–8 Sprites, Music Packs, Loading Screens, Banners, and Exclusives.
- **Pink `"PH"` Placeholder Icon Removal (`server/phIconDetector.ts`):** Automatically detects and **completely cuts** any item whose icon URL matches placeholder tokens (`t_placeholder`, `placeholder_item`, `missing_icon`, `t_icon_ph`, `_ph_`) or whose rendered PNG has Epic's hot-pink/magenta background with white `"PH"` lettering — scanning both disk-cached and freshly fetched icons so placeholder items never appear in tiles, section counts, or totals.
- **Save the World (STW) Armory & Exclusive Catalog (`server/stwLockerChecker.ts`, `server/stwExclusives.ts`):** Released-only STW catalog & collage renderer covering Founder's Pack tiers (`Standard` through `Ultimate` including Nocturno, Drumroll, Deconstructor, Quickshot, Blazing Masamune, Revolt, Heroes, Defenders & cross-mode BR grants), Platform/Promotional exclusives (PS+, Xbox, Twitch Prime, Battle Breakers), Starter Packs, Birthday Brigade, and all 5 Storm King Mythics.
- **All-in-One Cross-Era STW Max Inventory & Modded Perks (`server/stwCrossEraMax.ts`, `project-r-backend/src/stw/`, `src/components/StwMaxArmoryPanel.tsx`):**
  - Cross-era build compatibility from **`Cert-CL-3532353` (Early Access / Chapter 1) through `v44.10+` (UE5)** with automatic era caps (Pre-Recombobulator Skill/Research Tree for `Cert-CL-3532353`–`v4.10`, Hero Loadouts & PL 130/131 for `v4.20`–`v13.10`, Ventures 50 / Superchargers / Account PL 145 / Item PL 144 for `v13.20`–`v44.10+`).
  - Strict released-only filtering (zero `TBD`, unreleased, dev/test, NPC/husk/boss/mistmonster, empty names, or pink `"PH"` placeholders).
  - Canonical deduplication (`<= 1` Sunbeam + `1` Brightcore schematic for branching T4/T5 Ranged & Melee; `1` canonical copy for Traps, Heroes, Survivors, Defenders & Gadgets) with **deterministic UUIDv5 GUIDs** (`NAMESPACE_STW`) for 100% idempotent re-runs and isolated Collection Book profiles (`cb:` prefix in `collection_book_schematics0` & `collection_book_people0`).
  - Slot-capped Backpack (`<= 240` slots in `theater0`) & Storage (`<= 160` slots in `outpost0`) filled with `999` stacks of T1–T5 crafting materials and `5,000` Wood/Stone/Metal.
  - **1920×1080 Composite PNG Summary Card** (`GET /api/projectr/stw/summary-card/:accountId.png`) and live preview/download in the portal UI.
  - **Strict Sandbox / Online Progression Isolation:** Applying STW max locks out Online Progression commits (`match_reward`, `gameplay_progress`, `POST /api/projectr/online-progression/commit`) with **HTTP `403`** until STW inventory is reset.
- **Adaptive `.pak`/`.utoc` Asset Diff Scanner & Dataminer Studio:** Hardware-tier detection, container indexing against `asset_baseline.json`, JSON/Markdown/CSV diff export, dynamic AES keyring hot-reloading (`config/aes_keyring.json`, `scripts/watch_new_season.py`), and calendar event simulation (`/fortnite/api/calendar/v1/timeline`).
- **C++20 SEH-Safe Reflection & STW Gameserver Hooks:** Showcase spawner (`!give`, `!skin`, `!emote`, `!event`, `!freeze`, `!freecam`, `!god`, `!dump`), multi-perk `AFortPickup` replication (clamping UE4 legacy builds to PL 130 and UE5 builds to PL 144 while preserving perk arrays), and Sandbox-only **`!stwmax`** (`240` slot cap) and **`!dropmodded`** chat commands.
- **Offline Single-Player & Private LAN Vaults:** Isolated `redb 2.1` vaults (`offline_vault.redb` vs. `online_vault.redb`) keep solo changes separate from private LAN lobbies. No live Epic connection.
- **Discord Companion Bot & Slash Commands:** `/status`, `/stats`, `/shop`, `/locker`, `/stw-exclusives` (`list`, `inspect`, `grant`, `max`, **`max-inventory`**, **`drop-pack`**), `/bot`, `/preset`, and `/season`.
- **Lobby Bots (Local Backend):** **Lobby Bots (Local)** portal tab, `/bot` Discord command group, virtual bots, local party engine, presets, and an AES-256-GCM vault in `ProjectR_Data/lobby_bots.sqlite`. Local backend and local XMPP only.

---

## Save the World Max Inventory & Locker API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/projectr/stw/status` | `GET` | Read current STW max state, tier/perk mode, PL, counts, and isolation lock |
| `/api/projectr/stw/max-inventory` | `POST` | Apply cross-era STW max (`tierMode`, `perkMode`, `includeFounders`, `fillBackpack`, `fillStorage`) |
| `/api/projectr/stw/reset-inventory` | `POST` | Reset STW max state and clear the Online Progression `403` guard |
| `/api/projectr/stw/drop-pack` | `POST` | Fill Backpack (`<= 240` slots) with preset (`all`, `msk`, `founders`, `traps`) |
| `/api/projectr/stw/summary-card/:accountId.png` | `GET` | Render and return the composite `1920×1080` PNG summary card |
| `/api/projectr/online-progression/commit` | `POST` | Guarded Online Progression commit (returns `403` while STW max is active) |
| `/api/stw/locker/cache-status`, `/cache-warm`, `/render` | `GET` / `POST` | STW armory icon cache & collage renderer (excludes dupes, TBD & pink `PH` icons) |
| `/api/stw/exclusives/list`, `/inspect/:itemId`, `/grant`, `/max-sandbox`, `/render` | `GET` / `POST` | Verified retail STW exclusives browser, bundle grants & showcase card renderer |
| `/api/locker/cache-status`, `/cache-warm`, `/render` | `GET` / `POST` | BR locker collage renderer (all categories, zero unreleased or pink `PH` icons) |

---

## Portal Sync (Site → Vault → Launcher → Backend → Hook → Gameserver)

Four creator toggles are shared by the web site, the launcher, the Rust backend, the hook, and the gameserver:

| Toggle | `portal_vault.json` key | Where it applies |
| --- | --- | --- |
| Disable Marks (Clean HUD) | `disableMarks` | Gameserver reflection on the local player (`bShowPlayerMarks` / `bShowMarks` / `bShowDevMarks`, best effort) |
| Classic Emote Wheel | `classicEmoteWheel` | Gameserver reflection on the local controller (`bUseClassicEmoteWheel` / `SetUseClassicEmoteWheel`, best effort) |
| Victory Crowns | `victoryCrowns` (0–99999) | Backend profile `athena.stats.attributes.crown_wins` + `common_core.stats.attributes.victory_crowns`; gameserver reflection |
| Ranked Rank | `rankedRank` (max 32 chars) | Backend profile `ranked_rank` / `ranked_tier`; gameserver reflection (best effort) |

---

## Static Dev Site (`public/devsite/`)

The static **Dev Site** lives in `public/devsite/` and ships with the Pages build at `https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/devsite/`.

- **Hero intro video:** `media/intro.mp4` plays muted on load with a **Replay intro** control.
- **Modes & Portal Sync preview:** pick **Offline Single Player** or **Online Multiplayer (Private LAN)** and preview/copy `portal_vault.json` settings saved in `localStorage`.
- **Showcase, Lobby Bots, downloads & FAQ:** static overview with PNG cosmetic renders. Discord sign-in still requires the local portal (`npm run dev` on port 3000).

---

## Lobby Bots (Local Backend Only)

| Piece | Path | What it does |
| --- | --- | --- |
| Backend module | `project-r-backend/src/lobby_bot.rs` | Virtual bot accounts, Tokio worker pool, local party engine, chat commands, presets, AES-256-GCM vault, REST API and `WS /ws/lobby-bots` |
| SQLite store | `ProjectR_Data/lobby_bots.sqlite` | Isolated tables `lobby_bots`, `bot_device_auth_vault`, `bot_presets` (+ `lobby_bot_migrations`). Player vaults are never touched |
| Portal proxy | `server/lobbyBotsProxy.ts` | Same-origin `/api/lobby-bots/*` and `/api/assets/png/*` passthrough to the local backend |
| Portal page | `src/components/LobbyBotManagerPanel.tsx` | **Lobby Bots (Local)** tab: spawn modal, vault drawer, fleet cards, locker/style customizer, JSON presets, party chat |
| Discord commands | `server/lobbyBotDiscord.ts`, `server.ts` | `/bot spawn`, `link`, `unlink`, `stop`, `status`, `skin`, `backbling`, `pickaxe`, `emote`, `kicks`, `style`, `party`, `mode`, `whitelist`, `chat`, plus interactive buttons |

**Environment variables:**
- `LOBBY_BOT_VAULT_KEY` — 32 random bytes (64 hex chars or base64) for AES-256-GCM device-auth encryption.
- `LOBBY_BOT_EPIC_CLIENT_ID` / `LOBBY_BOT_EPIC_CLIENT_SECRET` — optional OAuth client for validating `device_auth` grants.
- `PROJECTR_ADMIN_SECRET` — optional shared secret sent via `X-ProjectR-Admin-Secret`.

---

## Running Locally (Web Portal)

```bash
npm install
npm run dev    # Runs Express + Vite portal on http://localhost:3000
npm run lint   # TypeScript type-check (tsc --noEmit)
npm run build  # Production Vite build
```

Rust and C++20 components are built separately with Cargo / CMake / MSVC (`project-r-gameserver.sln`) or `.github/workflows/build_release.yml`.

---

## Scope & Limits

1. **No unreleased, `TBD`, dev/test, duplicate, or pink `"PH"` placeholder items:** Both BR locker and STW armory pipelines strictly exclude unreleased, `TBD`, dev/test, NPC/husk/boss assets, duplicate entries, and items carrying Epic's hot-pink `"PH"` placeholder icon.
2. **Strict Sandbox isolation:** Legacy dual-element and modded 6x STW perks stay isolated to Offline / Sandbox mode; once STW max is applied, Online Progression commits are blocked with HTTP `403` until reset.
3. **No live Epic bypass or live crossplay:** `project-r-hook` redirects Epic/XMPP/EAC hosts to `127.0.0.1` or your private LAN host for offline / private sessions only. There is no OpenSSL pinning bypass, anti-cheat bypass, or live retail party/crossplay connection.
4. **No live bytecode injection:** Emotes and showcase commands run through local UE reflection in `ProjectR_GS.dll` (`InitializeAbilitySystem` + `ServerPlayEmoteItem` / `PlayEmoteItem`).
5. **No pre-built binaries committed here:** Compile `ProjectR-Launcher`, `ProjectR-Backend`, `ProjectR_Hook.dll`, and `ProjectR_GS.dll` locally or via `.github/workflows/build_release.yml`.
6. **Local-only Lobby Bots:** `/bot` and the **Lobby Bots (Local)** tab run on the local backend and local XMPP bridge (`:3552`) only.
