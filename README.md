# 🎮 Project R — `V3.0.0` (Dataminer & Showcase Suite)

**Jump back through every era of Fortnite — solo offline or on your private LAN, powered by Rust, C++20, and a sleek cross-platform suite.**

**Links:** [Online Site (GitHub Pages)](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/) · [Discord Server](https://discord.gg/EU5dTS8aTf) · [GitHub Repository](https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0)

> **Discord login:** Discord sign-in runs on the local portal (`bun run dev` / `npm run dev` on port 3000). The static GitHub Pages site has no backend, so it cannot log in.

![Release](https://img.shields.io/badge/Release-V3.0.0-ff6b35?style=for-the-badge)
![Build](https://img.shields.io/badge/Build-2026.03.00-2563eb?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Win%20%7C%20Mac%20%7C%20Linux%20%7C%20Chromebook%20%7C%20LAN%20Bridge-10b981?style=for-the-badge)


> [!TIP]
> **New in `V3.0.0` (The Dataminer & Showcase Suite):** Complete Unreal Engine container indexing (`OT1` to `v44.10+`), live AES keyring hot-reloading (`config/aes_keyring.json`), adaptive `.pak`/`.utoc` asset diffing with Markdown/CSV export, calendar event trigger engine (`/fortnite/api/calendar/v1/timeline`), C++20 SEH-safe reflection spawner (`!give`, `!skin`, `!emote`, `!event`, `!freeze`, `!freecam`, `!god`), cross-platform Python patch watcher (`scripts/watch_new_season.py`), and dedicated **Dataminer Studio** web portal tab!

---

## ✨ What's Inside (V3.0.0 Dataminer & Showcase Suite)

- **🔍 Adaptive `.pak`/`.utoc` Asset Diff Scanner:** Automatically detects system hardware tiers (Low-Spec 256MB streamed chunking, Mid-Range Rayon parallel indexing, and Workstation `mmap`), scans installed Fortnite container catalogs, compares assets against baseline (`asset_baseline.json`), and exposes rich JSON, Markdown, and CSV diff reports.
- **🔑 Dynamic AES Keyring & Watcher:** Hot-reload master and per-pak GUID AES keys without restarting the server or client (`POST /api/admin/aes/reload`), complete with background file stabilization guards via `scripts/watch_new_season.py`.
- **📅 Calendar Event & Timeline Simulator:** Toggle live events (`Event_TheEnd_BlackHole`, `Event_Device_Doomsday`, `Event_Galactus_NexusWar`, `Event_BigBang_Multiverse`, `Event_Winterfest_Blizzard`) and playlist overrides directly into `/fortnite/api/calendar/v1/timeline`.
- **🔥 C++20 SEH-Safe Reflection Showcase Engine:** Instant in-game spawner (`!give`, `!skin`, `!emote`, `!event`, `!freeze`, `!freecam`, `!god`, `!dump`) backed by `GUObjectArray` reflection and exception-safe memory validation inside `ProjectR_GS.dll`.
- **🕹️ Offline Single-Player & Online Multiplayer (Private LAN) for Older Builds:** Older builds (`OT1` to `v44.10`) run solo offline on `127.0.0.1` or as online multiplayer on your own private LAN. Set the host IPv4 in the portal or dev site, and the backend plus XMPP bridge listen for your squad. Isolated `redb 2.1` vaults (`offline_vault.redb` vs. `online_vault.redb`) keep solo changes apart from shared lobbies. No live Epic connection.
- **🤖 Discord Companion Bot & Web Portal:** Rich Presence, `/status`, `/stats`, `/shop`, `/locker`, `/stw`, and the V3.0.0 **Dataminer & Showcase Studio** tab.
- **🦾 Lobby Bots (Local Backend):** **Lobby Bots (Local)** portal tab, `/bot` Discord command group, virtual bots, local party engine, presets, and an AES-256-GCM device-auth vault in `ProjectR_Data/lobby_bots.sqlite`. Local backend and local XMPP only.

---

## 🖥️ Dev Site (`public/devsite/`)

The static **Dev Site** lives in `public/devsite/` and ships with the Pages build at `https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/devsite/`.

* **Hero intro video:** `media/intro.mp4` starts from the first frame on every page load (muted loop), and the **Replay intro** button restarts it at any time.
* **Modes:** pick **Offline Single Player** or **Online Multiplayer (Private LAN)** for older builds and set the private LAN host IPv4.
* **Portal Sync preview:** the four creator toggles, progression mode, V-Bucks, build version, and creator code save in the browser (`localStorage`) and show the exact JSON to copy into the local portal.
* **Showcase:** real `.png` cosmetic renders with rarity frames and PNG downloads.
* **Lobby Bots, features, download steps, and FAQ:** the full Project R feature set in one page.
* **Discord linking:** sign-in needs the local portal (`npm run dev` on port 3000). The static page cannot log in; it saves settings in the browser instead.

To deploy the site to Freebuff Sites, keep `index.html`, `site.css`, `site.js`, and `media/` in `devsite-deploy/public/`, add a `worker.mjs` that serves `env.ASSETS`, and point the manifest at it.

---

## 🎛️ Portal Sync (Site → Vault → Launcher → Backend → Hook → Gameserver)

Four creator toggles are shared by the web site, the launcher, the Rust backend, the hook and the gameserver:

| Toggle | `portal_vault.json` key | Where it applies |
| --- | --- | --- |
| Disable Marks (Clean HUD) | `disableMarks` | Gameserver reflection on the local player (`bShowPlayerMarks` / `bShowMarks` / `bShowDevMarks`, best effort) |
| Classic Emote Wheel | `classicEmoteWheel` | Gameserver reflection on the local controller (`bUseClassicEmoteWheel` / `SetUseClassicEmoteWheel`, best effort) |
| Victory Crowns | `victoryCrowns` (0–99999) | Backend profile `athena.stats.attributes.crown_wins` + `common_core.stats.attributes.victory_crowns`; gameserver reflection (`crown_wins` / `SetVictoryCrowns`) |
| Ranked Rank | `rankedRank` (max 32 chars) | Backend profile `ranked_rank` / `ranked_tier`; gameserver reflection (`ranked_placement` / `SetRankedTier`, best effort) |

### 1. Configure via the Web Site
* Open the **Online Site** or **Offline Portal** and go to the **Portal Sync** tab.
* Toggle **Progression Mode** vs **Unlock All**, set V-Bucks, pick a curated preset, choose a build version (`OT1 – v44.10`), and set the four creator toggles.
* Saving the toggles writes `ProjectR_Data/portal_vault.json` and forwards them to the local backend with `POST /api/projectr/portal/sync` (best effort).

### 2. Configure via the Launcher
* Use the desktop **ProjectR-Launcher** → **Portal & Hybrid Sync** tab.
* **Pull from Portal** reads `/api/vault` (fallback: `ProjectR_Data/portal_vault.json`). **Push to Portal** posts the same toggles to the web portal.
* **Sync to Local Backend** writes `portal_vault.json`, posts the four toggles to `POST /api/projectr/portal/sync`, and syncs mode, V-Bucks, season and equipped items.
* At launch the launcher also passes `PROJECTR_PORTAL_SYNC_JSON` to the client process.

### 3. Backend, Hook and Gameserver
* **Rust backend (`ProjectR-Backend`):** stores the toggles in `AccountVault.portal_sync` (redb), writes them into the `athena` / `common_core` profile attributes served by `QueryProfile`, and exposes `GET`/`POST /api/projectr/portal/sync` (POST requires `X-ProjectR-Admin-Secret` when `PROJECTR_ADMIN_SECRET` is set).
* **Hook (`ProjectR_Hook.dll`):** reads `PROJECTR_PORTAL_SYNC_JSON` → `ProjectR_Data/portal_vault.json` → defaults and exports `ProjectR_Hook_GetPortalSyncJson` and `ProjectR_Hook_RefreshPortalSync`.
* **Gameserver (`ProjectR_GS.dll`):** reads env → hook export → `portal_vault.json` → defaults at match start and player possession, applies the toggles through UE reflection, and exports `ProjectR_GS_ApplyPortalSync` and `ProjectR_GS_GetPortalSyncReportJson`.

### 4. Configure via Discord
* `/preset id:preset_1` — loads the #1 Rarest Black, Gold & Cosmic preset into the local vault.
* `/launcher-hybrid action:launch` — the launcher opens the local offline session (loopback only).
* `/season version:44.10` — switches the active build version.

---

## 🧪 Local Emote Path (Offline / Creative Only)
* The gameserver initializes the AbilitySystemComponent (`InitializeAbilitySystem`) before applying a loadout or playing an emote.
* Emotes are sent with the proper UE parameter structs: `ServerPlayEmoteItem(FortItemDefinition* EmoteAsset, float RandomNumber)` and, as a fallback, `PlayEmoteItem(FortItemDefinition* EmoteAsset)`.
* The old code passed the emote asset pointer as the params buffer. UE then read the asset object as the asset pointer and played nothing.

---

## 🦾 Lobby Bots (Local Backend Only)

`ProjectR-LobbyBot` adds local lobby bots to the portal and the backend.

| Piece | Path | What it does |
| --- | --- | --- |
| Backend module | `project-r-backend/src/lobby_bot.rs` | Virtual bot accounts, Tokio worker pool, local party engine, chat commands, presets, AES-256-GCM vault, REST API and `WS /ws/lobby-bots` |
| SQLite store | `ProjectR_Data/lobby_bots.sqlite` | Isolated tables `lobby_bots`, `bot_device_auth_vault`, `bot_presets` (+ `lobby_bot_migrations`). Player vaults are never touched |
| Portal proxy | `server/lobbyBotsProxy.ts` | Same-origin `/api/lobby-bots/*` and `/api/assets/png/*` passthrough to the local backend |
| Portal page | `src/components/LobbyBotManagerPanel.tsx` | **Lobby Bots (Local)** tab: spawn modal, vault drawer, fleet cards, locker and style customizer, JSON presets, party chat |
| Discord commands | `server/lobbyBotDiscord.ts`, `server.ts` | `/bot spawn`, `link`, `unlink`, `stop`, `status`, `skin`, `backbling`, `pickaxe`, `emote`, `kicks`, `style`, `party`, `mode`, `whitelist`, `chat`, plus `[Ready Up]`, `[Stop Emote]`, `[Randomize Flex]`, `[Leave Party]` buttons |

**What bots can do:** spawn virtual accounts (`bot_<short>@projectr.local`) with zero setup; join, ready, unready, promote, kick and leave local parties; auto-accept friend requests and party invites (with whitelist); leave the party at match launch in `bot_lobby` mode; set the private-server playlist and AI fill; change cosmetics by name, bare id or template id; set level, crown wins and platform badge; save and share JSON presets; and answer party chat commands.

**Party chat / whisper commands:** `!skin`, `!emote`, `!stopemote`, `!backpack`, `!pickaxe`, `!kicks`, `!wrap`, `!level`, `!crowns`, `!platform`, `!ready`, `!unready`, `!leave`, `!promote`, `!kick`, `!playlist`, `!preset save|load`, `!help`.

**REST API (`:3553` admin / proxied on the portal as `/api/lobby-bots`):**
- `GET /api/lobby-bots`, `GET /api/lobby-bots/catalog`, `GET|POST /api/lobby-bots/presets`
- `POST /api/lobby-bots/spawn`, `POST /api/lobby-bots/:id/stop`, `POST /api/lobby-bots/:id/resume`, `DELETE /api/lobby-bots/:id`
- `PATCH /api/lobby-bots/:id/cosmetics`, `PATCH /api/lobby-bots/:id/settings`, `POST /api/lobby-bots/:id/party/action`, `POST /api/lobby-bots/:id/events`, `POST /api/lobby-bots/:id/chat`
- `POST /api/lobby-bots/vault/link`, `GET /api/lobby-bots/vault`, `DELETE /api/lobby-bots/vault/:id`
- `GET /ws/lobby-bots` (WebSocket snapshot stream)

**Backend environment variables:**
- `LOBBY_BOT_VAULT_KEY` — 32 random bytes as 64 hex characters (`openssl rand -hex 32`) or base64. It unlocks the AES-256-GCM vault. Without it, vault linking stays locked.
- `LOBBY_BOT_EPIC_CLIENT_ID` / `LOBBY_BOT_EPIC_CLIENT_SECRET` — optional OAuth client that allows the `device_auth` grant. The backend calls Epic's standard token endpoint once to validate a linked account and never stores the token.
- `PROJECTR_ADMIN_SECRET` — optional shared secret for the loopback admin API. Set the same value for the backend and the portal so the proxy sends `X-ProjectR-Admin-Secret`.

**How to change bot behavior:** change values live in the **Lobby Bots (Local)** tab or with `/bot ...` in Discord. For code changes, edit `project-r-backend/src/lobby_bot.rs` (settings, automation, chat commands, catalog) or `src/components/LobbyBotManagerPanel.tsx` (UI).

**Limits:** bots exist on the local backend, the local XMPP bridge (`:3552`) and the dashboard only. Linked device-auth entries are stored encrypted but are not used to connect to Epic's live XMPP or live parties. The offline client has no friend or party roster service, so bots show up in the dashboard, local party engine and local XMPP presence, not as retail Fortnite friends.

---

## 🚫 Scope and Limits (No List)
1. **No hybrid launcher / no live bypass:** There is no `ProjectR-Hybrid-Launcher.exe`, no OpenSSL pinning bypass, and no "kick-bypass" handshake. The desktop launcher is `ProjectR-Launcher`, and it starts offline / loopback sessions.
2. **No live retail crossplay:** There is no live Epic XMPP party, no "Switch 2 / console crossplay", and no live-server traffic splitting. `project-r-hook` redirects Epic/XMPP/EAC hosts to `127.0.0.1` (or your private LAN host) for offline / private sessions only.
3. **No live bytecode injection:** Emotes run through local UE reflection in `ProjectR_GS.dll` (`InitializeAbilitySystem` + `ServerPlayEmoteItem` / `PlayEmoteItem`). There is no synthetic montage bytecode injection, and nothing is sent to Epic's live UEFN servers.
4. **No guarantee on client HUD hooks:** The four toggles are synced end-to-end (site → vault → launcher → backend → hook → gameserver) and the backend profile values are deterministic. The reflection names used for Disable Marks, Classic Emote Wheel and the Ranked display are best effort per game build; the gameserver reports each one in `ProjectR_GS_GetPortalSyncReportJson`.
5. **No pre-built binaries here:** This repository does not ship built `ProjectR-Launcher.exe`, `ProjectR-Backend.exe`, `ProjectR_Hook.dll` or `ProjectR_GS.dll` from this change. Build them with `.github/workflows/build_release.yml` or locally (`cargo build --release`, MSVC `project-r-gameserver.sln`).
6. **No live Epic lobby bots:** `/bot`, the **Lobby Bots (Local)** tab and the REST API run bots on the local backend and local XMPP bridge only. Linked device-auth entries stay encrypted in SQLite and are never used to join Epic's live XMPP, live parties or live matchmaking. Nothing changes what live players see, and there is no anti-cheat bypass.
