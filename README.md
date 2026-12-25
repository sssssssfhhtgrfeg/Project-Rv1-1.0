# 🎮 Project R — `V3.0.0` (Dataminer & Showcase Suite)

**Jump back through every era of Fortnite — solo offline or squad up with your friends online, all powered by Rust, C++20, and a sleek cross-platform suite.**

![Release](https://img.shields.io/badge/Release-V3.0.0-ff6b35?style=for-the-badge)
![Build](https://img.shields.io/badge/Build-2026.03.00-2563eb?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Win%20%7C%20Mac%20%7C%20Linux%20%7C%20Chromebook%20%7C%20Consoles-10b981?style=for-the-badge)

### 🔗 Sites & Portals
- **Online Multiplayer (Hosted Shared Portal):** [ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app)
- **Offline Single-Player Local Portal:** `http://127.0.0.1:3000` *(Backend `:3551` · XMPP `:3552` · Match/Creative `:7777`)*
- **LAN Multiplayer Portal & Voice Relay:** `http://<HOST_IP>:3000` · `ws://<HOST_IP>:3000/ws/voice`
- **GitHub Repository & Releases:** [github.com/sssssssfhhtgrfeg/Project-RV1](https://github.com/sssssssfhhtgrfeg/Project-RV1)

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
| **Offline Single-Player (Backend & XMPP)** | `http://127.0.0.1:3551` • `ws://127.0.0.1:3552` | `ProjectR_Data/offline_vault.redb` | Zero-internet solo play, lockers, Creative 1.0 islands, STW, and bot lobbies. |
| **Offline Single-Player (Web Portal)** | `http://127.0.0.1:3000` | Read/API only | Primary local companion portal, locker viewer & V3 Dataminer Studio. |
| **Online Multiplayer / LAN (Backend & XMPP)** | `http://<HOST_IP>:3551` • `ws://<HOST_IP>:3552` | `ProjectR_Data/online_vault.redb` | Testing parties, shared Creative hubs, XMPP presence, and matches with friends. |
| **Online Multiplayer (Portal & Voice Relay)** | `http://<HOST_IP>:3000` • `ws://<HOST_IP>:3000/ws/voice` | Read/API + in-memory rooms | Primary LAN/multiplayer portal and self-hosted HMAC voice chat relay. |
| **Online Multiplayer (Hosted Shared Portal)** | [https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app) | Read/API only | Publicly hosted companion portal for online multiplayer & Discord OAuth setup. |
| **Match & Creative Server (UDP)** | `127.0.0.1:7777` (`60 Hz`) | In-memory | Local/LAN BR match phases, Creative Hub/minigame loop, storm shrinking & AI bots. |

---

## 🚀 Quickstart (V3.0.0)

1. **Copy Safe Config Templates**:
   ```powershell
   Copy-Item ProjectR.example.toml ProjectR.toml
   Copy-Item .env.example .env
   ```
2. **Start the Web Portal & Backend Suite**:
   ```powershell
   npm install
   npm run dev
   ```
3. **Open the Dataminer Studio**:
   Navigate to `http://127.0.0.1:3000` and click **Dataminer Studio (V3)** in the sidebar to inspect new-season asset diffs, hot-reload AES keys, and trigger live calendar events!
