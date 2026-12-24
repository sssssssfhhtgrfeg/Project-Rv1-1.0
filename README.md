# 🎮 Project Rv1 — `V.01.20`

**Jump back through every era of Fortnite — solo offline or squad up with your friends online, all powered by Rust, C++20, and a sleek cross-platform suite.**

![Release](https://img.shields.io/badge/Release-V.01.20-ff6b35?style=for-the-badge)
![Build](https://img.shields.io/badge/Build-2026.01.20-2563eb?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Win%20%7C%20Mac%20%7C%20Linux%20%7C%20Chromebook%20%7C%20Consoles-10b981?style=for-the-badge)

> [!TIP]
> **New in `V.01.20` (Build `2026.01.20`):** Isolated **Offline Single-Player** & **Online Multiplayer** vaults, partial-ownership bundle pricing in the shop, Chromebook (Crostini / Wine / Android) launcher support, static `/MT` gameserver builds, and cleaner Discord bot commands!

---

## ✨ What's Inside

- **🕹️ Offline Single-Player & Online Multiplayer:** Play completely solo on your own machine or invite friends to test over LAN / multiplayer — each mode stays neatly isolated in its own `redb` vault (`offline_vault.redb` vs. `online_vault.redb`).
- **🕰️ Multi-Era Support (`OT1` – `v44.10`):** Swap cleanly between classic and modern builds, complete with `athena`, `common_core`, `campaign`, `creative`, and `metadata` MCP profiles plus Locker V4 loadouts.
- **🛒 Smart Item Shop & Legacy Importer:** Curated ShopAI rotation with **partial-ownership bundle deduction math** (never pay twice for items you already own!) and a deduplicating legacy importer (`athena.json` + `shop.json`).
- **⚡ Rust + C++20 Speed:** Lightweight local HTTP/EOS + XMPP WebSocket backend paired with a C++20 reflection-based gameserver foundation running at 60 Hz with storm-steering AI bots, real weapon stats, era-aware spawn points, and self-hosted Boss/Henchman/Follower behavior trees.
- **🌍 Play Almost Anywhere:** First-class presets for Windows Desktop, Gaming Laptops, Handhelds (ROG Ally, Legion Go, Steam Deck), Linux Desktop, **Chromebook (Crostini / Wine / Android)**, Mac (Apple Silicon M1–M6+ & Intel), Xbox Dev Mode, and Jailbroken PS5 (Itemzflow loose-folder guide).
- **🤖 Discord Companion Bot:** Rich Presence, `/status`, `/stats`, `/chapter`, `/season`, `/lockout`, `/platform`, `/presets`, `/shop`, `/locker` (AK47 1080×1080 equipped loadout card), `/stw`, `/stw-quests`, `/backpack`, `/claim`, and `/launcher` right from Discord.

---

## 🌐 Modes & Sites

| Mode / Site | Default Endpoint | Storage | What It's For |
| :--- | :--- | :--- | :--- |
| **Offline Single-Player (Backend & XMPP)** | `http://127.0.0.1:3551` • `ws://127.0.0.1:3552` | `ProjectR_Data/offline_vault.redb` | Zero-internet solo play, lockers (24,680+ released cosmetics), STW, and bot lobbies. |
| **Offline Single-Player (Web Portal)** | `http://127.0.0.1:3000` | Read/API only | Primary local companion portal & locker viewer for solo offline play. |
| **Online Multiplayer / LAN (Backend & XMPP)** | `http://<HOST_IP>:3551` • `ws://<HOST_IP>:3552` | `ProjectR_Data/online_vault.redb` | Testing parties, XMPP presence, and matches with friends. |
| **Online Multiplayer (Portal & Voice Relay)** | `http://<HOST_IP>:3000` • `ws://<HOST_IP>:3000/ws/voice` | Read/API + in-memory rooms | Primary LAN/multiplayer portal and self-hosted HMAC voice chat relay. |
| **Online Multiplayer (Hosted Shared Portal)** | `https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app` | Read/API only | Publicly hosted companion portal for online multiplayer & Discord OAuth setup. |
| **Match Server (UDP)** | `127.0.0.1:7777` (`60 Hz`) | In-memory | Local/LAN match phase loop, storm shrinking & AI bots. |
| **GitHub Repository** | `https://github.com/sssssssfhhtgrfeg/Project-RV1` | Source & Releases | Source code, issues, PRs, and release builds. |

---

## 🔧 Under the Hood

| Module | Vibe Check |
| :--- | :--- |
| `project-r-shared` | The blueprint vault — shared Rust types, version presets (`OT1`–`v44.10`), and device configs. |
| `project-r-backend` | The brain — Axum HTTP/EOS server, XMPP presence router, Party V2, ShopAI, and isolated `redb` storage. |
| `project-r-gameserver` | The arena — C++20 `/MT` static DLL with SEH-safe reflection probes, `runtime_diagnostics.json`, match phases, storm shrinking, real weapon stats (`gameplay_data.hpp`), and self-hosted Boss/Henchman/Follower BT AI & vendor engine (`boss_vendor_ai.hpp`). |
| `project-r-hook` | The traffic cop — in-process Win32 detour hook redirecting Epic hosts to your configured backend with env-based safeguards. |
| `project-r-launcher` | The cockpit — native `egui` launcher with one-click setup, preflight diagnostics, Wine/Proton detection, and device bridge exporter. |
| `project-r-discord` | The squadmate — Discord Gateway v10 bot syncing slash commands, AK47 equipped loadout cards, admin gating, and Rich Presence. |
| `project-r-backporter` | The time machine — .NET 10 CLI using CUE4Parse & UAssetAPI to stage assets and Kicks metadata (`retoc`/`UnrealPak` ready). |
| `src/` + `server.ts` | The showroom — React/TypeScript web portal plus the zero-dependency local voice relay (`server/voiceRelay.ts`); never touches the backend database directly! |
| `pr33-fixes/` | Optional staged patch (`pr33_fixes.patch`) covering upstream PR #33 race/MinGW/MSVC `/WX`/Rust review fixes. |

---

## 🚀 Quickstart (Get Playing Fast)

### 1. Config Setup
Copy the safe templates — **never commit your real `.env` or `ProjectR.toml`!**
```powershell
Copy-Item ProjectR.example.toml ProjectR.toml
Copy-Item .env.example .env
```
> [!NOTE]
> Set `[project].mode = "offline_single_player"` for solo play or `"online_multiplayer"` for testing with friends. Each mode automatically uses its own isolated vault file.

### 2. Grab a Release (Easiest!)
Download **`V.01.20`** from GitHub Releases:
- **Windows:** Run `ProjectR-Setup-Windows-x64.exe` or extract `ProjectR-Windows-x64.zip`.
- **Mac (Apple Silicon & Intel):** Extract `ProjectR-macOS-Universal.tar.gz` and double-click `Install-ProjectR.command`.
- **Linux, Steam Deck & Chromebook (Crostini):** Extract `ProjectR-Linux-x64.tar.gz` and run `./install-projectr.sh`.

### 3. Build From Source
```powershell
# Full Windows package + SHA256SUMS.txt
.\build_release.ps1

# Web Portal (Node.js)
npm install
npm run dev
```

On **Windows**, run `.\ProjectR-Launcher.exe` to detect your build, export device profiles, and start your Offline or Online Multiplayer session.

> [!TIP]
> Running the Discord Portal? Add your active callback under **OAuth2 -> Redirects** in the Discord Developer Portal:
> - Offline Single-Player: `http://127.0.0.1:3000/api/auth/discord/callback`
> - Online Multiplayer (Hosted Shared): `https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app/api/auth/discord/callback`

---

## ✅ Implemented vs. `[LIVE-SERVICE EXCLUDED]`

| Feature Area | Status | Notes |
| :--- | :--- | :--- |
| Multi-era HTTP/EOS MCP + XMPP WebSocket (`OT1`–`v44.10`) | **Implemented** | `redb` 2.1 single-writer mutex + `.redb.bak` backup before schema v2 migrations. |
| Matchmaking pool, Party V2, Locker V4, ShopAI + lockout | **Implemented** | Deterministic UTC seed rotation + partial-ownership bundle pricing. |
| C++20 `/MT` gameserver foundation + STW/BR/LTM/Sprites/AI | **Implemented** | SEH-safe multi-era reflection probes (`GObjects`/`GNames`/`ProcessEvent`). Requires MSVC + live client testing on Windows. |
| Discord Bot + AK47 1080×1080 Equipped Loadout Card | **Implemented** | Admin-gated mutating commands (`/chapter`, `/season`, `/grant`, `/lockout`, `/vbucks`, `/peely`, `/locker mode`). |
| UEFN Island Discovery | `[LIVE-SERVICE EXCLUDED]` | Requires Epic proprietary live backend discovery indices and CDN signing. |
| On-Island Creative Phone & Live Devices | `[LIVE-SERVICE EXCLUDED]` | Requires live server-side Creative asset streaming and proprietary device RPCs. |
| Boss / Vendor Behavior-Tree AI | **Implemented (Self-Hosted)** | Pure-C++20 BT engine (`project-r-gameserver/boss_vendor_ai.hpp`) handles Patrol/Alert/Engage/Retreat/Enrage/Keycard drops, Follower follow/revive, and atomic Gold-Bar vendor transactions. Original Epic-authored `.uasset` BT graphs remain `[LIVE-SERVICE EXCLUDED]`. |
| Voice Chat Relay | **Implemented (Self-Hosted)** | Zero-dependency HTTP + `/ws/voice` binary Opus/PCM relay (`server/voiceRelay.ts`) with HMAC room tokens and mute/deafen enforcement. Proprietary Vivox/EOS cloud SFU servers remain `[LIVE-SERVICE EXCLUDED]`. |

---

## 🤖 Optional AI & Admin Env Vars (`.env`)

- `DISCORD_OWNER_ID` / `PROJECTR_DEV_DISCORD_IDS` — authorizes mutating Discord slash commands and `[EPIC] carmiela` dev role parity.
- `PROJECTR_ADMIN_SECRET` — shared secret sent via `X-ProjectR-Admin-Secret` for protected admin endpoints.
- `PROJECTR_VOICE_SECRET` — optional HMAC-SHA256 signing secret (16+ chars) for `/api/voice/*` and `/ws/voice` room tokens (uses an ephemeral random key per process when unset).
- `GEMINI_API_KEY`, `GEMINI_MODEL_AUDIT`, `GEMINI_THINKING_LEVEL`, `GEMINI_MODEL_FAST`, `GEMINI_MODEL_FALLBACK` — optional Google AI Studio / Gemini Helium audit configuration.

---

## 🛟 Troubleshooting & Credits

Stuck on Windows Defender warnings, Chromebook Wine setup, PS5 Itemzflow (`CE-100028-1`), `redb` `.bak` recovery, or Discord redirects?
👉 Check out [**`TROUBLESHOOTING.md`**](./TROUBLESHOOTING.md) — it has step-by-step fixes and SHA-256 verification commands.

Huge thanks to everyone testing **Project-RV1**, preserving gaming history, and breaking bots in custom lobbies. Built with passion by the Project Rv1 community — have fun out there!
