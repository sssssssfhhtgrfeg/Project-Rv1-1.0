# 🎮 Project Rv1 — `V.01.20`

**Jump back through every era of Fortnite — solo offline or squad up with your friends online, all powered by Rust, C++20, and a sleek cross-platform suite.**

![Release](https://img.shields.io/badge/Release-V.01.20-ff6b35?style=for-the-badge)
![Build](https://img.shields.io/badge/Build-2026.01.20-2563eb?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-Workspace-dea584?style=for-the-badge&logo=rust&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599c?style=for-the-badge&logo=cplusplus&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React_Portal-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/Platforms-Win%20%7C%20Mac%20%7C%20Linux%20%7C%20Chromebook%20%7C%20Consoles-10b981?style=for-the-badge)

### 🔗 Sites & Portals
- **Online Multiplayer (Hosted Shared Portal):** [ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.
- **Offline Single-Player Local Portal:** `http://127.0.0.1:3000` *(Backend `:3551` · XMPP `:3552` · Match/Creative `:7777`)*
- **LAN Multiplayer Portal & Voice Relay:** `http://<HOST_IP>:3000` · `ws://<HOST_IP>:3000/ws/voice`
- **GitHub Repository & Releases:** [github.com/sssssssfhhtgrfeg/Project-RV1](https://github.com/sssssssfhhtgrfeg/Project-RV1)

> [!TIP]
> **New in `V.01.20` (Build `2026.01.20` — Creative 1.0 & Preservation Update):** Full self-hosted **Fortnite Creative 1.0** (`v7.00`–`v44.10+`) with Hub + 16 player portals, On-Island Creative Phone (`WID_CreativeTool`), Flight/Phase, Prefab/Gallery spawning, `CreativeDeviceEngine` (25 interactive devices + Channels `1–300` & Direct Event Binding), `AFortMinigame` Start/End/Reset loop, `.pak`/`.utoc` asset scanning, and 12-digit `XXXX-XXXX-XXXX` island codes on isolated `redb 2.1` schema v3 vaults — alongside an opt-in **`Check for Updates`** (`SHA256SUMS.txt` verified) launcher updater, isolated **Offline Single-Player** & **Online Multiplayer** vaults, partial-ownership bundle pricing, Chromebook support, static `/MT` gameserver builds, and tutorials for all 9 platforms below!

---

## ✨ What's Inside

- **🛠️ Self-Hosted Creative 1.0 (`v7.00` – `v44.10+`):** Activate the Creative Hub with up to 16 personal portals, wield the Creative Phone (`WID_CreativeTool`) with Flight & Phase, spawn Prefabs/Galleries/Props, wire up the **top 25 interactive Creative devices** via Channels `1–300` or Direct Event Binding, run full `AFortMinigame` Start/End/Reset rounds, scan installed `.pak`/`.utoc` catalogs, and save/publish islands with 12-digit `XXXX-XXXX-XXXX` codes.
- **🕹️ Offline Single-Player & Online Multiplayer:** Play completely solo on your own machine or invite friends to test over LAN / multiplayer — each mode stays neatly isolated in its own `redb` 2.1 schema v3 vault (`offline_vault.redb` vs. `online_vault.redb`).
- **🕰️ Multi-Era Support (`OT1` – `v44.10+`):** Swap cleanly between classic and modern builds (including **Chapter 2 Season 3 `v13.40`**, Chapter 1, Chapter 2 Remix, and up to `v44.10+`), complete with `athena`, `common_core`, `campaign`, `creative`, and `metadata` MCP profiles plus Locker V4 loadouts.
- **🛒 Smart Item Shop & Legacy Importer:** Curated ShopAI rotation with **partial-ownership bundle deduction math** (never pay twice for items you already own!) and a deduplicating legacy importer (`athena.json` + `shop.json`).
- **⚡ Rust + C++20 Speed:** Lightweight local HTTP/EOS + XMPP WebSocket backend paired with a C++20 reflection-based gameserver running at 60 Hz with storm-steering AI bots, real weapon stats, era-aware spawn points, self-hosted Boss/Henchman/Follower behavior trees, and the opt-in **`Check for Updates`** (`SHA256SUMS.txt` verified) launcher updater.
- **🌍 Play Almost Anywhere:** First-class presets for Windows Desktop, Gaming Laptops, Windows Handhelds (ROG Ally, Legion Go, MSI Claw), Linux Desktop, Steam Deck / SteamOS, Mac (Apple Silicon M1–M6+ & Intel), Chromebook (Crostini / Wine / Android), Xbox Dev Mode, and Jailbroken PS5 (Itemzflow loose-folder guide).
- **🤖 Discord Companion Bot:** Rich Presence, `/status`, `/stats`, `/chapter`, `/season`, `/lockout`, `/platform`, `/presets`, `/shop`, `/locker` (AK47 1080×1080 equipped loadout card), `/stw`, `/stw-quests`, `/stwshop`, `/backpack`, `/claim`, and `/launcher` right from Discord.

---

## 🌐 Modes & Sites

| Mode / Site | Default Endpoint | Storage | What It's For |
| :--- | :--- | :--- | :--- |
| **Offline Single-Player (Backend & XMPP)** | `http://127.0.0.1:3551` • `ws://127.0.0.1:3552` | `ProjectR_Data/offline_vault.redb` | Zero-internet solo play, lockers, Creative 1.0 islands, STW, and bot lobbies. |
| **Offline Single-Player (Web Portal)** | `http://127.0.0.1:3000` | Read/API only | Primary local companion portal & locker viewer for solo offline play. |
| **Online Multiplayer / LAN (Backend & XMPP)** | `http://<HOST_IP>:3551` • `ws://<HOST_IP>:3552` | `ProjectR_Data/online_vault.redb` | Testing parties, shared Creative hubs, XMPP presence, and matches with friends. |
| **Online Multiplayer (Portal & Voice Relay)** | `http://<HOST_IP>:3000` • `ws://<HOST_IP>:3000/ws/voice` | Read/API + in-memory rooms | Primary LAN/multiplayer portal and self-hosted HMAC voice chat relay. |
| **Online Multiplayer (Hosted Shared Portal)** | [https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app) | Read/API only | Publicly hosted companion portal for online multiplayer & Discord OAuth setup. |
| **Development Preview Portal** | [https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app) | Read/API only | Live development preview portal for testing upcoming web UI changes. |
| **Match & Creative Server (UDP)** | `127.0.0.1:7777` (`60 Hz`) | In-memory | Local/LAN BR match phases, Creative Hub/minigame loop, storm shrinking & AI bots. |
| **GitHub Repository** | [https://github.com/sssssssfhhtgrfeg/Project-RV1](https://github.com/sssssssfhhtgrfeg/Project-RV1) | Source & Releases | Source code, issues, PRs, `SHA256SUMS.txt` manifests, and release builds. |

---

## 🚀 Quickstart (All Builds)

1. **Copy Safe Config Templates** *(never commit your real `.env` or `ProjectR.toml`)*:
   ```powershell
   Copy-Item ProjectR.example.toml ProjectR.toml
   Copy-Item .env.example .env
   ```
2. **Pick Mode in `ProjectR.toml`**:
   - Solo offline play -> `mode = "offline_single_player"`
   - Squads / LAN multiplayer -> `mode = "online_multiplayer"`
3. **Download Release `V.01.20` or Build From Source**:
   ```powershell
   # Windows full build + SHA256SUMS.txt
   .\build_release.ps1

   # Web Companion Portal + Self-Hosted Voice Relay (all desktop OSes)
   npm install
   npm run dev
   ```
4. **Pick Your Hardware Tutorial Below** — every supported PC, laptop, handheld, Mac, Chromebook, and console has dedicated setup steps!

---

## 📖 Tutorials by Platform & Hardware

### Hardware Profile Cheat Sheet

| Platform / Hardware | Device ID | Default Preset | How It Connects |
| :--- | :--- | :--- | :--- |
| [1. Windows Desktop (x64)](#1-windows-desktop-x64) | `windows_desktop` | DX12 + Nanite (UE5) / DX12 (UE4 Late), 144 FPS | Localhost `127.0.0.1` + `ProjectR_Hook.dll` + `ProjectR_GS.dll` |
| [2. Gaming Laptops](#2-gaming-laptops-144hz240hz-dx12) | `gaming_laptop` | `1920x1080`, DX12, Fullscreen, 144 FPS | Localhost `127.0.0.1` + `ProjectR_Hook.dll` + `ProjectR_GS.dll` |
| [3. Windows Handhelds (ROG Ally / Legion Go / Claw)](#3-windows-handhelds-rog-ally--legion-go--msi-claw) | `handheld_windows` | `1280x720`, DX11, ES31 Performance, 60 FPS | Localhost `127.0.0.1` + `ProjectR_Hook.dll` + `ProjectR_GS.dll` |
| [4. Linux Desktop (Ubuntu / Fedora / Arch / Bazzite)](#4-linux-desktop-ubuntu--fedora--arch--mint--bazzite) | `linux_desktop` | `1920x1080`, DX11, 144 FPS | Native Linux backend/launcher + Proton / Wine (`winhttp=n,b`) |
| [5. Steam Deck / SteamOS](#5-steam-deck--steamos-handhelds) | `handheld_linux` | `1280x720`, DX11, ES31 Performance, 60 FPS | Native Linux backend + Non-Steam Proton Experimental |
| [6. Mac (Apple Silicon M1–M6+ & Intel)](#6-mac-apple-silicon-m1m6--intel-macos) | `mac_apple` | `2560x1600`, DX11, 120 FPS | Native Universal binaries + CrossOver / Whisky / GPTK |
| [7. Chromebook (Crostini / Wine / Android)](#7-chromebook-chromeos-linux-crostini--android) | `chromebook` | `1920x1080`, DX11, 144 FPS | Crostini native backend + Wine (x86_64) or Android LAN Bridge |
| [8. Xbox Dev Mode (Series X\|S & Xbox One)](#8-xbox-dev-mode-xbox-series-xs--xbox-one) | `xbox_dev_mode` | `1920x1080`, VSync On, 120 FPS | Host LAN Bridge (`http://<HOST_IP>:3551`) + Xbox Device Portal |
| [9. Jailbroken PS5 (etaHEN / kstuff + Itemzflow)](#9-jailbroken-ps5-etahen--kstuff--itemzflow) | `ps5_jailbroken` | `1920x1080`, VSync On, 120 FPS | Host LAN Bridge + Loose Unpacked Folder (No `.pkg`) |

---

### 1. Windows Desktop (x64)
1. **Install:** Download **`ProjectR-Setup-Windows-x64.exe`** (installs to `%LOCALAPPDATA%\Programs\Project R`) or extract **`ProjectR-Windows-x64.zip`** and run **`installers\Install-ProjectR.bat`**.
2. **Verify & Whitelist:** Custom DLLs (`ProjectR_Hook.dll` & static `/MT` `ProjectR_GS.dll` — no VC++ Redistributable required) can trigger Windows Security on first run:
   - Compare SHA-256 hashes against `SHA256SUMS.txt` with `Get-FileHash .\ProjectR_Hook.dll -Algorithm SHA256`.
   - Open **Windows Security -> Virus & threat protection -> Manage settings -> Exclusions -> Add Folder** and add your Project R folder.
3. **Configure Build & Hardware:**
   - Open `ProjectR-Launcher.exe`.
   - Pick your Fortnite client folder (e.g., **Chapter 2 Season 3 `v13.40`**, `v31.40`, or `v44.10`) — or let auto-detection match it.
   - Click **`Prepare & Clone Client`** (creates `ProjectRClient-Win64-Shipping.exe`, stages `winhttp.dll` / `ProjectR_Hook.dll`, and writes `GameUserSettings.ini` into `%LOCALAPPDATA%\FortniteGame\Saved_ProjectR_*\Config\WindowsClient\`).
4. **Play:** Click **Launch Backend** -> **Launch Game** (Solo Offline or Squads with `online_multiplayer`).

---

### 2. Gaming Laptops (144Hz–240Hz DX12)
1. Install using **`ProjectR-Setup-Windows-x64.exe`** or **`ProjectR-Windows-x64.zip`**, then add the folder exclusion in Windows Security.
2. **Set Profile:** In `ProjectR-Launcher.exe` (or Discord `/platform device:gaming_laptop`, or `ProjectR.toml` -> `[platform] target_device = "gaming_laptop"`), apply the **Gaming Laptop** preset (`1920x1080`, `PreferredRHI=DX12`, `bPreferD3D12InGame=True`, `144 FPS`, `FullscreenMode=1`).
3. **Avoid Optimus / Integrated GPU Stutter:**
   - Plug into AC power and select **Best Performance** in Windows Power settings.
   - Open **Windows Settings -> System -> Display -> Graphics**, browse to `ProjectRClient-Win64-Shipping.exe`, and set **GPU Preference -> High Performance (Discrete GPU)**.
4. Click **Prepare & Clone Client**, start the backend, and launch.

---

### 3. Windows Handhelds (ROG Ally / Legion Go / MSI Claw)
1. Run **`ProjectR-Setup-Windows-x64.exe`** and whitelist the install folder in Windows Security.
2. **Select Handheld Preset:** Set target hardware to **`handheld_windows`** in the launcher (`Export Device Config`) or Web Portal. This writes a battery-and-APU-friendly `GameUserSettings.ini`:
   - `ResolutionSizeX=1280`, `ResolutionSizeY=720`
   - `PreferredRHI=DX11`, `bPreferD3D12InGame=False`, `bPreferFeatureLevelES31=True`
   - `bUseNanite=False`, `FrameRateLimit=60.000000`, `FullscreenMode=1`
3. **Handheld Control Tips:**
   - Switch controller mode in Armoury Crate / Legion Space / MSI Center M from **Desktop** to **Gamepad** before entering a match.
   - Set **15W–25W Performance/Turbo TDP** and allocate **4 GB–6 GB VRAM** for UE5 builds (`v19.00+`). UE4 builds like **v13.40** run locked at 60 FPS on `15W`!
4. Run **Launch Backend** -> **Launch Game**.

---

### 4. Linux Desktop (Ubuntu / Fedora / Arch / Mint / Bazzite)
Native Linux binaries (`ProjectR-Launcher`, `ProjectR-Backend`, `ProjectR-Bot`, `libProjectR_Hook.so`) run directly on `127.0.0.1`, while Win64 Fortnite client builds run seamlessly through **Proton Experimental / GE-Proton / Wine / Lutris**.

1. **Install Project Rv1 Native Suite:**
   ```bash
   tar -xzf ProjectR-Linux-x64.tar.gz
   cd ProjectR-Linux-x64
   chmod +x install-projectr.sh
   ./install-projectr.sh
   ```
   *(Installs binaries & desktop menu shortcut into `~/.local/share/ProjectR`.)*
2. **Install Wine or Proton** (skip if using Steam Proton / Lutris / Heroic):
   - **Ubuntu / Debian / Mint:** `sudo apt update && sudo apt install -y wine`
   - **Fedora / Bazzite:** `sudo dnf install -y wine` (or use Heroic / Bottles / Steam with Proton Experimental)
   - **Arch / CachyOS:** `sudo pacman -S wine`
3. **Configure Device Preset:** Select **`linux_desktop`** in `ProjectR-Launcher` (`1920x1080`, DX11, `144 FPS`) and click **Export Device Config**.
4. **Launch Game:**
   - Launching from `ProjectR-Launcher` automatically detects `proton` / `wine` / `wine64` and injects `WINEDLLOVERRIDES="winhttp=n,b"`.
   - If launching manually via Steam / Lutris / Heroic, set Launch Options / Env:
     ```bash
     WINEDLLOVERRIDES="winhttp=n,b" %command%
     ```
     and copy the exported `DefaultEngine.ini` (`McpUrl="http://127.0.0.1:3551"`, `XmppServerUrl="ws://127.0.0.1:3552"`) into your client's `FortniteGame/Config/DefaultEngine.ini`.

---

### 5. Steam Deck / SteamOS Handhelds
1. Hold Power -> **Switch to Desktop Mode**.
2. Extract **`ProjectR-Linux-x64.tar.gz`**, open **Konsole**, and run:
   ```bash
   chmod +x install-projectr.sh
   ./install-projectr.sh
   ```
3. Launch **`~/.local/share/ProjectR/ProjectR-Launcher`**, choose device **`handheld_linux`** (`Steam Deck / Linux Handheld`), and click **Export Device Config** — this generates the `1280x720` **DX11 FeatureLevelES31 (`bUseNanite=False`, `60 FPS`)** `GameUserSettings.ini` and `DefaultEngine.ini`.
4. **Add to Steam:**
   - Click **Games -> Add a Non-Steam Game to My Library...** -> browse to `ProjectRClient-Win64-Shipping.exe` (or `FortniteClient-Win64-Shipping.exe`).
   - Open **Properties -> Compatibility** -> check **Force the use of a specific Steam Play compatibility tool** -> select **Proton Experimental**.
   - Under **Launch Options**, add:
     ```bash
     WINEDLLOVERRIDES="winhttp=n,b" %command%
     ```
5. Start `ProjectR-Backend` (from Launcher or terminal `~/.local/share/ProjectR/ProjectR-Backend`), then launch Fortnite in **Game Mode**! Lock SteamOS refresh rate to **60 Hz** in the Quick Access (`...`) menu for smooth frame pacing.

---

### 6. Mac (Apple Silicon M1–M6+ & Intel macOS)
1. **Install Native Universal Suite (`arm64` + `x86_64`):**
   - Extract **`ProjectR-macOS-Universal.tar.gz`**.
   - Double-click **`Install-ProjectR.command`** *(copies binaries into `~/Applications/Project R`, sets executable bits, and clears Gatekeeper quarantine via `xattr -cr`)*.
2. **Choose How You Play on Mac:**
   - **Option A — Local Mac Play (Native macOS Build or CrossOver / Whisky / Game Porting Toolkit):**
     1. Open `~/Applications/Project R/ProjectR-Launcher` and select **`mac_apple`** (`2560x1600`, DX11/Metal layer, `120 FPS`).
     2. Click **Start Backend** (`127.0.0.1:3551` & `:3552`) and **Export Device Config**.
     3. Run your native macOS build (for supported eras) OR drop a Win64 Fortnite build inside a **CrossOver / Whisky / GPTK** bottle with **D3DMetal + ESync/MSync** enabled and override `winhttp=n,b` in Wine Configuration (`winecfg -> Libraries -> winhttp (native, builtin)`).
   - **Option B — Mac as Dedicated LAN Bridge Host for Consoles/Squads:**
     1. Set `target_device = "xbox_dev_mode"` (or `"ps5_jailbroken"`) and `lan_bridge_enabled = true`, `lan_host_ip = "<YOUR_MAC_LAN_IP>"` in `ProjectR.toml`.
     2. Run `ProjectR-Backend` natively on Apple Silicon — near-zero CPU overhead!

---

### 7. Chromebook (ChromeOS Linux Crostini & Android)
> [!NOTE]
> `install-projectr.sh` compiles/runs native **x86_64** Linux binaries inside Crostini. For **ARM Chromebooks**, run the Android APK/build or connect as a companion client to a host PC/Mac over LAN Bridge.

1. **Enable Linux Environment:** Open ChromeOS **Settings -> About ChromeOS / Advanced -> Developers -> Linux development environment -> Turn on** (assign at least `20 GB` disk space if staging local client files).
2. **Install Project R Inside Crostini Terminal:**
   ```bash
   tar -xzf ProjectR-Linux-x64.tar.gz
   cd ProjectR-Linux-x64
   chmod +x install-projectr.sh
   ./install-projectr.sh
   ```
3. **For Intel/AMD (x86_64) Chromebooks:**
   - Install Wine and GPU acceleration support inside Crostini:
     ```bash
     sudo apt update && sudo apt install -y wine mesa-vulkan-drivers
     ```
   - Open **Project R Launcher** from the ChromeOS App Drawer, select **`chromebook`**, and click **Export Device Config** (`1920x1080` DX11 or lower resolution inside `GameUserSettings.ini` if using integrated Celeron/i3 graphics).
   - Launch via `ProjectR-Launcher` (auto-injects `WINEDLLOVERRIDES="winhttp=n,b"`).
4. **For ARM Chromebooks:** Point your Android build's `DefaultEngine.ini` (`ProjectR_Data/Devices/chromebook/DefaultEngine.ini`) at your host PC/Mac's LAN IP (`http://<HOST_IP>:3551`).

---

### 8. Xbox Dev Mode (Xbox Series X|S & Xbox One)
Xbox consoles connect over your home LAN to a **Windows, Mac, or Linux Host** running `ProjectR-Backend`.

1. **Configure Host PC/Mac:**
   - Find your host's private LAN IPv4 (e.g., `192.168.1.50` via `ipconfig` on Windows or `ifconfig`/`ip addr` on Mac/Linux).
   - In `ProjectR.toml`:
     ```toml
     [project]
     mode = "online_multiplayer"

     [platform]
     target_device = "xbox_dev_mode"
     lan_bridge_enabled = true
     lan_host_ip = "192.168.1.50"
     ```
   - Click **Export Device Config** in `ProjectR-Launcher` (or run `/platform device:xbox_dev_mode host_ip:192.168.1.50`) — this generates `ProjectR_Data/Devices/xbox_dev_mode/DefaultEngine.ini` & `GameUserSettings.ini` (`1920x1080`, `VSync=True`, `120 FPS`).
   - Allow ports **`3551/TCP`** (HTTP/EOS), **`3552/TCP`** (XMPP), **`3000/TCP`** (Web Portal/Voice), and **`7777/UDP`** (Match Gameserver) through your host firewall.
2. **Prepare Console:**
   - Install **Xbox Dev Mode Activation** from the Microsoft Store on your Xbox, switch to **Developer Mode**, and enable **Device Portal** in Dev Home.
3. **Sideload & Launch:**
   - Open `https://<XBOX_IP>:11443` in a browser on your host PC/Mac.
   - Upload your UWP/GDK build package + generated `DefaultEngine.ini` (`FortniteGame/Config/DefaultEngine.ini`).
   - Start `ProjectR-Backend` on the host, then launch the app from **Xbox Dev Home**.

---

### 9. Jailbroken PS5 (etaHEN / kstuff + Itemzflow)
> [!IMPORTANT]
> **Avoid `CE-100028-1`:** Do **not** repack native PS5 Fortnite builds into a `.pkg`. Always launch as a **loose unpacked folder** via Itemzflow! *(Older PS4 builds can still be packaged as PS4 fPKGs and run via backwards compatibility.)*

1. **Configure Host LAN Bridge:** Set `target_device = "ps5_jailbroken"`, `lan_bridge_enabled = true`, and `lan_host_ip = "<HOST_LAN_IP>"` in `ProjectR.toml` (and open firewall ports `3551/TCP`, `3552/TCP`, `7777/UDP`), then click **Export Device Config**.
2. **Enable PS5 Payloads:** Run your PS5 exploit -> load **`etaHEN`** and ensure **`kstuff`** is enabled.
3. **Copy Loose Build Files** *(choose FTP port `1337`/`2121` or an exFAT USB SSD)*:
   - Destination: `/data/games/ProjectR/` (internal FTP) or `/mnt/usb0/ProjectR/` (USB SSD).
   - Verify the folder contains: `eboot.bin`, `sce_sys/`, `sce_module/`, `FortniteGame/`, and `Engine/`.
   - Copy the generated `ProjectR_Data/Devices/ps5_jailbroken/DefaultEngine.ini` into **both**:
     - `FortniteGame/Saved/Config/PS5/DefaultEngine.ini`
     - `FortniteGame/Config/DefaultEngine.ini`
   - If `sce_sys/param.json` is missing, copy the generated `ProjectR_Data/Devices/ps5_jailbroken/sce_sys_param_example.json` to `sce_sys/param.json`.
4. **Launch in Itemzflow:** Open **Itemzflow** -> scan/browse `/data/games/ProjectR/` (or `/mnt/usb0/ProjectR/`) -> **Change App Type -> PS5 App** -> start `ProjectR-Backend` on your host -> **Launch Game**.

---

### 10. Offline Single-Player vs. Online Multiplayer Squads & Voice Chat

| Step | Offline Single-Player | Online Multiplayer / LAN Squads |
| :--- | :--- | :--- |
| **`ProjectR.toml` Mode** | `mode = "offline_single_player"` | `mode = "online_multiplayer"` |
| **Vault File Created** | `ProjectR_Data/offline_vault.redb` | `ProjectR_Data/online_vault.redb` |
| **LAN Bridge (`ProjectR.toml`)** | `lan_bridge_enabled = false` (`127.0.0.1`) | `lan_bridge_enabled = true`, `lan_host_ip = "<HOST_PRIVATE_IP>"` |
| **Ports to Open on Host** | None (Loopback only) | `3551/TCP` (EOS), `3552/TCP` (XMPP), `3000/TCP` (Portal/Voice), `7777/UDP` (Match) |
| **Friend Client Config** | N/A | Friends set `DefaultEngine.ini` `McpUrl="http://<HOST_IP>:3551"` & `XmppServerUrl="ws://<HOST_IP>:3552"` (or via Tailscale/ZeroTier/Radmin VPN IP). |
| **Squad Voice Chat** | Local mute/test only | Open `http://<HOST_IP>:3000` -> **Voice & Squad** card -> join Room ID (`ws://<HOST_IP>:3000/ws/voice` with HMAC room tokens). |
| **Discord OAuth2 Callback** | `http://127.0.0.1:3000/api/auth/discord/callback` | Hosted portal callback or `<YOUR_APP_URL>/api/auth/discord/callback` |

---

## 🔧 Under the Hood

| Module | What It Does |
| :--- | :--- |
| `project-r-shared` | Blueprint vault — shared Rust types, `eras.toml` presets (`OT1`–`v44.10+`), Creative 1.0 island/catalog schemas (`zstd` + `XXXX-XXXX-XXXX`), constant-time helpers, and 9 hardware configs. |
| `project-r-backend` | Axum HTTP/EOS server, XMPP presence router, Party V2, ShopAI, Creative island/mnemonic MCP & REST routes, and isolated `redb` 2.1 schema v3 storage. |
| `project-r-gameserver` | C++20 `/MT` static DLL with SEH-safe reflection probes, Creative 1.0 (`CreativeReflection`, Hub/16 portals, Phone/Flight/Phase, `CreativeDeviceEngine` 25 devices + Channels/Direct Binding, `AFortMinigame`), 60 Hz match phases, storm bots, `gameplay_data.hpp`, and Boss/Vendor BT AI (`boss_vendor_ai.hpp`). |
| `project-r-hook` | In-process Win32 detour hook redirecting Epic hosts to your configured backend with env-based safeguards. |
| `project-r-launcher` | Native `egui` launcher with one-click setup, preflight diagnostics, Wine/Proton detection, opt-in GitHub release updater (`SHA256SUMS.txt` verified), Creative `.pak`/`.utoc` asset scanner, and 9 device bridges. |
| `project-r-discord` | Discord Gateway v10 bot syncing slash commands, AK47 equipped loadout cards, admin gating, and Rich Presence. |
| `project-r-backporter` | .NET 10 CLI using CUE4Parse & UAssetAPI to stage assets, Kicks metadata, and export Creative `.pak`/`.utoc` catalogs (`scan-creative`, `retoc`/`UnrealPak` ready). |
| `src/` + `server.ts` | React/TypeScript web companion portal plus the zero-dependency local voice relay (`server/voiceRelay.ts`); never opens `redb` directly. |
| `pr33-fixes/` | Optional staged patch (`pr33_fixes.patch`) covering upstream PR #33 race/MinGW/MSVC `/WX`/Rust review fixes. |

---

## ✅ Implemented vs. `[LIVE-SERVICE EXCLUDED]`

| Feature Area | Status | Notes |
| :--- | :--- | :--- |
| Multi-era HTTP/EOS MCP + XMPP WebSocket (`OT1`–`v44.10+`) | **Implemented** | `redb` 2.1 single-writer mutex + `.redb.bak` backup before schema v2/v3 migrations. |
| Opt-In Verified Launcher Updater (`Check for Updates`) | **Implemented** | User-triggered check against GitHub Releases (`releases/latest`); strictly verifies `SHA256SUMS.txt` before staging, and lets users **Apply**, **Skip**, or **Dismiss** (no silent background patching). |
| Matchmaking pool, Party V2, Locker V4, ShopAI + lockout | **Implemented** | Deterministic UTC seed rotation + partial-ownership bundle pricing. |
| C++20 `/MT` gameserver foundation + STW/BR/LTM/Sprites/AI | **Implemented** | SEH-safe multi-era reflection probes (`GObjects`/`GNames`/`ProcessEvent`). Requires MSVC + live client testing on Windows. |
| Discord Bot + AK47 1080×1080 Equipped Loadout Card | **Implemented** | Admin-gated mutating commands (`/chapter`, `/season`, `/grant`, `/lockout`, `/vbucks`, `/peely`, `/platform`, `/locker mode`). |
| UEFN Island Discovery & CDN | **Implemented (Zero-CDN Creative 1.0 & Playground LTM)** | Replaces live-service CDN with portable `actors_msgpack` blueprints, four built-in starter maps (`1111-1111-1111` 1v1 Build Reset, `2222-2222-2222` Tilted Zone Wars, `3333-3333-3333` Box Fight, `4444-4444-4444` Aim/Edit Course), `.rv1map` ZIP archive sharing, and isolated `redb` 2.1 vaults. |
| On-Island Creative Phone & Live Devices | **Implemented (Self-Hosted)** | Cross-era Creative 1.0 (`v7.00`–`v44.10+`): Hub + 16 portals, `WID_CreativeTool`, Flight/Phase, Playset/Gallery/Prefab spawning, top 25 interactive devices, Channels `1–300` + Direct Event Binding, `AFortMinigame` Start/End/Reset loop, build-aware `.pak`/`.utoc` scanning, `12`-digit `XXXX-XXXX-XXXX` codes, and isolated `redb 2.1` persistence (`offline_vault.redb` / `online_vault.redb`). |
| Boss / Vendor Behavior-Tree AI | **Implemented (Merged via In-Game Client Reflection)** | Launching Fortnite merges both systems and makes Epic's system work! In-process `ProjectR_GS.dll` hooks live `FortAthenaAIBotController` and `FortAIPawn` objects, bridging our C++20 BT engine (`boss_vendor_ai.hpp`) with the client's native `.uasset` animations, sounds, NavMesh pathfinding, keycard drops, and vendor mechanics. |
| Voice Chat Relay | **Implemented (Self-Hosted)** | Zero-dependency HTTP + `/ws/voice` binary Opus/PCM relay (`server/voiceRelay.ts`) with HMAC room tokens and mute/deafen enforcement. Proprietary Vivox/EOS cloud SFU servers remain `[LIVE-SERVICE EXCLUDED]`. |

---

### 🔍 Technical Rationale: Why Certain Live-Service Features Are Excluded & How Launching Merges Them

When running Project R, core game services run fully self-hosted. Here is how launching the game activates systems and how live-service boundaries are handled:

1. **Boss, Henchman & Vendor Behavior-Tree AI (`.uasset`):**
   - **Standalone State:** Outside the game (backend/web portal only), Epic's compiled `.uasset` behavior tree graphs cannot execute on their own because they require the Unreal Engine client runtime, `UWorld`, and NavMesh navigation.
   - **How Launching Merges Both:** **Launching Fortnite merges both systems and makes Epic's native system work!** When you launch via `ProjectR-Launcher`, `ProjectR_GS.dll` hooks into the client process via reflection (`ReflectionResolver`), attaching our C++20 behavior tree state machine (`boss_vendor_ai.hpp`) directly to Epic's in-engine `FortAthenaAIBotController`, `FortAIPawn`, and NavMesh. This triggers authentic in-game animations, movement, weapon firing, gold-bar vendor dialogues, and keycard/mythic loot drops in live matches.

2. **UEFN Live Discovery & Official CDN Streaming:**
   - **Why it's not possible:** Requires Epic Games' proprietary closed-source cloud discovery indices and cryptographic private keys to authorize and stream `.utoc`/`.ucas` asset packs over official Epic CDN servers.
   - **How Project R works around it:** We built a zero-CDN self-hosted Creative 1.0 & Playground LTM fallback system supporting 12-digit island codes, `.rv1map` ZIP archive import/export sharing, and four built-in starter maps (`1111-1111-1111` through `4444-4444-4444`).

3. **Commercial Vivox / EOS Cloud SFU Voice Servers:**
   - **Why it's not possible:** Proprietary enterprise corporate voice infrastructure.
   - **How Project R works around it:** We provide a zero-dependency self-hosted HTTP + WebSocket Opus/PCM voice relay (`server/voiceRelay.ts`) with HMAC room token authentication.

---



---

## 🛟 Troubleshooting & Credits

Stuck on Windows Defender warnings, Chromebook Wine setup, PS5 Itemzflow (`CE-100028-1`), `redb` `.bak` recovery, or Discord redirects?
👉 Check out [**`TROUBLESHOOTING.md`**](./TROUBLESHOOTING.md) — it has step-by-step fixes and SHA-256 verification commands.

Huge thanks to everyone testing **Project-RV1**, preserving gaming history, and breaking bots in custom lobbies. Built with passion by the Project Rv1 community — have fun out there!
