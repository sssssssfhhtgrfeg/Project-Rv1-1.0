# Project Rv1 — Troubleshooting & Setup Guide (`V.01.20`)

**Sites:** [Shared Portal](https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app) · [Dev Preview](https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app) · Local Portal `http://127.0.0.1:3000` · [GitHub Releases](https://github.com/sssssssfhhtgrfeg/Project-RV1)

Having a hiccup? Here are the quick fixes for the most common issues on Windows, Mac, Linux, Chromebook, and consoles.

---

## 1. Windows Defender / SmartScreen Warning (`ProjectR_Hook.dll` & `ProjectR_GS.dll`)

Custom in-process DLL hooks are routinely flagged as false positives by antivirus software on first download.

### Verify File Integrity (SHA-256)
`ProjectR-Launcher` also includes a non-intrusive **Check for Updates** button in the top bar that queries GitHub Releases only when clicked, verifies downloads automatically against `SHA256SUMS.txt`, and stages updates under `ProjectR_Data/updates/` for you to apply or skip (never silent background self-patching).

Before launching manually downloaded archives, compare your files against `SHA256SUMS.txt` from the official GitHub Release:
```powershell
Get-FileHash .\ProjectR-Windows-x64.zip -Algorithm SHA256
Get-FileHash .\ProjectR_Hook.dll -Algorithm SHA256
Get-FileHash .\ProjectR_GS.dll -Algorithm SHA256
```

### Add a Folder Exclusion in Windows Security
1. Open **Start** -> **Windows Security** -> **Virus & threat protection**.
2. Click **Manage settings** under *Virus & threat protection settings*.
3. Scroll to **Exclusions** -> **Add or remove exclusions**.
4. Click **Add an exclusion** -> **Folder** and select your Project Rv1 folder (e.g. `C:\ProjectR\`).

### Static Runtime (`/MT`)
`ProjectR_GS.dll` is configured for static CRT linking (`/MT` in Release, `/MTd` in Debug) so clean Windows installs do not need a separate Visual C++ Redistributable download. If `runtime_diagnostics.json` cannot be written next to the game executable, it automatically falls back to `%LOCALAPPDATA%\ProjectR\runtime_diagnostics.json`.

---

## 2. Offline vs. Online Multiplayer Database Isolation

Project Rv1 stores account data in an embedded single-writer ACID database (`redb`), never opened directly by the web portal:
- **Offline Single-Player** (`mode = "offline_single_player"`): writes to `ProjectR_Data/offline_vault.redb`.
- **Online Multiplayer / LAN** (`mode = "online_multiplayer"`): writes to `ProjectR_Data/online_vault.redb`.

Switching modes in `ProjectR.toml` automatically keeps both vaults strictly separated.

---

## 3. Chromebook (ChromeOS Linux / Crostini) & Linux / Steam Deck

1. On Chromebook: open **Settings** -> **Advanced** -> **Developers** -> turn on **Linux development environment (Crostini)**.
2. Extract `ProjectR-Linux-x64.tar.gz` and run:
   ```bash
   chmod +x install-projectr.sh
   ./install-projectr.sh
   ```
3. To run Windows (`.exe`) Fortnite builds on Linux or x86_64 Chromebooks, install Wine or Proton:
   ```bash
   sudo apt update && sudo apt install -y wine
   ```
   The launcher detects `proton` / `wine` / `wine64` automatically and sets `WINEDLLOVERRIDES="winhttp=n,b"`.
4. On ARM Chromebooks, use the Android client or connect to a host PC/Mac over LAN bridge.

---

## 4. Jailbroken PS5 (`CE-100028-1` `.pkg` Error)

Native PS5 builds fail if repacked as `.pkg`. Use the loose-folder method instead:
1. Enable `etaHEN` + `kstuff` on your PS5.
2. Copy your unpacked build + exported `DefaultEngine.ini` to `/data/games/ProjectR/` (FTP) or `/mnt/usb0/ProjectR/` (exFAT USB).
3. Scan and launch via **Itemzflow** while your host PC/Mac runs the backend on your private LAN IP.

---

## 5. Discord OAuth2 Redirect URIs & Environment Variables

Copy `.env.example` to `.env` and `ProjectR.example.toml` to `ProjectR.toml` (never commit either file — both are ignored by `.gitignore`).

If you rotate your Discord OAuth2 secret or change domains/ports, add the exact matching Redirect URI in the **Discord Developer Portal -> OAuth2 -> Redirects**:
- **Offline Single-Player Portal:** `http://127.0.0.1:3000/api/auth/discord/callback`
- **Online Multiplayer (Hosted Shared Portal):** `https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app/api/auth/discord/callback`
- **Online Multiplayer (Custom Host/Domain):** `<YOUR_APP_URL>/api/auth/discord/callback`

Optional environment variables:
- `DISCORD_BOT_TOKEN` — enables slash commands and live Gateway presence.
- `DISCORD_OWNER_ID` / `PROJECTR_DEV_DISCORD_IDS` — comma-separated Discord snowflake IDs permitted to execute mutating admin commands (`/chapter`, `/season`, `/grant`, `/lockout`, `/vbucks`, `/peely`, `/locker mode`).
- `PROJECTR_ADMIN_SECRET` — enables shared-secret verification (`X-ProjectR-Admin-Secret`) on protected backend operations.
- `PROJECTR_HOST` / `PROJECTR_HTTP_PORT` / `PROJECTR_XMPP_PORT` / `PROJECTR_UDP_PORT` — overrides default loopback endpoints (`127.0.0.1`, `3551`, `3552`, `7777`).
- `PROJECTR_AES_KEY` — optional AES key for `project-r-backporter` (or pass `--aes-key`).
- `PROJECTR_VOICE_SECRET` — optional HMAC-SHA256 secret (16+ chars) for self-hosted `/api/voice/*` and `/ws/voice` room tokens (defaults to an ephemeral random key per process).
- `GEMINI_API_KEY`, `GEMINI_MODEL_AUDIT` (`gemini-helium`), `GEMINI_THINKING_LEVEL` (`xhigh`), `GEMINI_MODEL_FAST`, `GEMINI_MODEL_FALLBACK` — optional Google AI Studio audit env vars (never commit real keys).

---

## 6. Restoring Automatic `redb` Backups (`.redb.bak`)

`project-r-backend` uses embedded ACID **`redb` 2.1** (serialized via a single-writer mutex — not SQLite). Before applying a schema migration (currently v3 with `CREATIVE_ISLANDS_TABLE` and `CREATIVE_MNEMONICS_TABLE`), it automatically writes a `.redb.bak` backup beside the active vault (`offline_vault.redb.bak` or `online_vault.redb.bak`).

To roll back after a bad migration or interrupted write:
1. Stop `ProjectR-Backend`.
2. Rename the broken `.redb` file (e.g. `offline_vault.redb` -> `offline_vault.redb.broken`).
3. Copy `offline_vault.redb.bak` -> `offline_vault.redb`.
4. Restart `ProjectR-Backend`.

---

## 7. `[LIVE-SERVICE EXCLUDED]` vs. Self-Hosted Replacements

- **On-Island Creative 1.0 (`v7.00`–`v44.10+`) — Implemented (Self-Hosted):** Creative Hub + 16 portals, `WID_CreativeTool`, Flight/Phase, Prefab/Gallery spawning, top 25 devices with Channels `1–300` & Direct Event Binding, `AFortMinigame` loop, `.pak`/`.utoc` scanner, and 12-digit island codes.
- **Proprietary Boss / Vendor `.uasset` Graphs — Implemented (Self-Hosted):** Replaced by a C++20 Behavior-Tree engine (`project-r-gameserver/boss_vendor_ai.hpp`) for Patrol/Alert/Engage/Retreat/Enrage/Keycard drops, Follower follow/revive, and Gold-Bar vendor transactions; original Epic-authored `.uasset` assets remain `[LIVE-SERVICE EXCLUDED]`.
- **Cloud Voice Media Servers (Vivox / EOS RTC) — Implemented (Self-Hosted):** Replaced by a zero-dependency HTTP + `/ws/voice` binary Opus/PCM relay (`server/voiceRelay.ts`) with HMAC room tokens and mute/deafen enforcement; proprietary Vivox/EOS cloud SFU servers remain `[LIVE-SERVICE EXCLUDED]`.
- **UEFN Island Discovery & CDN (`[LIVE-SERVICE EXCLUDED]`):** Requires Epic's signed discovery backend and live CDN island catalog.

---

## 8. Scrubbing Old Git History (If You Ever Committed Secrets)

If you have a local `.git` repository where `ProjectR.toml`, `.env`, `*.db*`, tokens, or AES keys were committed in the past, adding them to `.gitignore` only stops *future* commits. Scrub history with:
```bash
pip install git-filter-repo
git filter-repo --invert-paths --path ProjectR.toml --path .env --path-glob '*.db*'
git push --force --all
git push --force --tags
```
Then rotate any Discord tokens or OAuth2 client secrets that were previously exposed.
