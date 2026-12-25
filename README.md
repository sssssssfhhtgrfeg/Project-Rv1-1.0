# 🎮 Project R — `V3.0.0` (Dataminer & Showcase Suite)

**Jump back through every era of Fortnite — solo offline or squad up with your friends online, all powered by Rust, C++20, and a sleek cross-platform suite.**

![Release](https://img.shields.io/badge/Release-V3.0.0-ff6b35?style=for-the-badge)
![Build](https://img.shields.io/badge/Build-2026.03.00-2563eb?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Win%20%7C%20Mac%20%7C%20Linux%20%7C%20Chromebook%20%7C%20Consoles-10b981?style=for-the-badge)

### 🔗 Sites & Portals (Zero-Backend Static Hosting)
- **Online Site:** [sssssssfhhtgrfeg.github.io/Project-Rv1-1.0](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/) *(Links straight to Offline Site)*
- **Offline Standalone Site:** [sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/) *(Also works straight from disk via `public/offline/index.html`, links straight back to Online Site)*
- **GitHub Repository & Releases:** [github.com/sssssssfhhtgrfeg/Project-Rv1-1.0](https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0)
- **No Backend Required for Either Site:** Both sites are pure static builds deployed via GitHub Pages (`.github/workflows/deploy_pages.yml`). You never need to run a web server off your backend just to open them.

> [!TIP]
> **New in `V3.0.0` (The Dataminer & Showcase Suite):** Complete Unreal Engine container indexing (`OT1` to `v44.10+`), live AES keyring hot-reloading (`config/aes_keyring.json`), adaptive `.pak`/`.utoc` asset diffing with Markdown/CSV export, calendar event trigger engine (`/fortnite/api/calendar/v1/timeline`), C++20 SEH-safe reflection spawner (`!give`, `!skin`, `!emote`, `!event`, `!freeze`, `!freecam`, `!god`), cross-platform Python patch watcher (`scripts/watch_new_season.py`), and dedicated **Dataminer Studio** web portal tab!

---

## ✨ What's Inside (V3.0.0 Dataminer & Showcase Suite)

- **🔍 Adaptive `.pak`/`.utoc` Asset Diff Scanner:** Automatically detects system hardware tiers (Low-Spec 256MB streamed chunking, Mid-Range Rayon parallel indexing, and Workstation `mmap`), scans installed Fortnite container catalogs, compares assets against baseline (`asset_baseline.json`), and exposes rich JSON, Markdown, and CSV diff reports.
- **🔑 Dynamic AES Keyring & Watcher:** Hot-reload master and per-pak GUID AES keys without restarting the server or client (`POST /api/admin/aes/reload`), complete with background file stabilization guards via `scripts/watch_new_season.py`.
- **📅 Calendar Event & Timeline Simulator:** Toggle live events (`Event_TheEnd_BlackHole`, `Event_Device_Doomsday`, `Event_Galactus_NexusWar`, `Event_BigBang_Multiverse`, `Event_Winterfest_Blizzard`) and playlist overrides directly into `/fortnite/api/calendar/v1/timeline`.
- **🔥 C++20 SEH-Safe Reflection Showcase Engine:** Instant in-game spawner (`!give`, `!skin`, `!emote`, `!event`, `!freeze`, `!freecam`, `!god`, `!dump`) backed by `GUObjectArray` reflection and exception-safe memory validation inside `ProjectR_GS.dll`.
- **🕹️ Offline Single-Player & Online Multiplayer:** Isolated `redb 2.1` vaults (`offline_vault.redb` vs. `online_vault.redb`) ensuring solo test modifications never leak into multiplayer shared lobbies.
- **🤖 Discord Companion Bot & Web Portal:** Rich Presence, `/status`, `/stats`, `/shop`, `/locker`, `/stw`, and the new V3.0.0 **Dataminer & Showcase Studio** tab.

---

## 🌐 Modes & Sites

| Mode / Site | Default Endpoint | Storage | What It's For |
| :--- | :--- | :--- | :--- |
| **Online Site (Multiplayer Portal)** | [https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/) | Static site → `online_vault.redb` on host | Online **multiplayer** portal (squads, parties, shared Creative hubs, XMPP presence, `/ws/voice`). Page is statically hosted on GitHub Pages; matches connect to your host PC on `:3551`/`:3552`. |
| **Offline Site (Single-Player Portal)** | [https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/) | Browser `localStorage` | Offline **single-player** companion (`public/offline/index.html`) — solo lockers, command reference & quick switch back to Online Multiplayer. |
| **Offline Single-Player (Game Backend)** | `http://127.0.0.1:3551` • `ws://127.0.0.1:3552` | `ProjectR_Data/offline_vault.redb` | Zero-internet solo gameplay, lockers, Creative 1.0 islands, STW, and bot lobbies. |
| **Online Multiplayer / LAN (Game Backend)** | `http://<HOST_IP>:3551` • `ws://<HOST_IP>:3552` | `ProjectR_Data/online_vault.redb` | Testing parties, shared Creative hubs, XMPP presence, and matches with friends. |
| **Match & Creative Server (UDP)** | `127.0.0.1:7777` (`60 Hz`) | In-memory | Local/LAN BR match phases, Creative Hub/minigame loop, storm shrinking & AI bots. |

---

## 🚀 Quickstart (V3.0.0)

1. **Open Either Static Site (No Backend Needed)**:
   - **Online Site:** [https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/)
   - **Offline Site:** [https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/](https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/) (or double-click `public/offline/index.html` locally)
   - Both sites include direct links to switch back and forth.
2. **Copy Safe Config Templates for Gameplay**:
   ```powershell
   Copy-Item ProjectR.example.toml ProjectR.toml
   Copy-Item .env.example .env
   ```
3. **Run the Standalone Game Binaries (No Web Portal Server Required)**:
   Launch `ProjectR-Backend.exe` and `ProjectR-Launcher.exe` directly for gameplay. To run the optional Dataminer patch watcher against your real Fortnite `.pak`/`.utoc` folder:
   ```powershell
   python3 scripts/watch_new_season.py --paks-dir "C:\Path\To\Fortnite\Content\Paks"
   ```
4. **Auto-Deploy Both Static Sites (GitHub Pages)**:
   In GitHub repository **Settings → Pages → Build and deployment**, select **GitHub Actions**. `.github/workflows/deploy_pages.yml` automatically publishes both `/` (Online Site) and `/offline/` (Offline Standalone Site).
