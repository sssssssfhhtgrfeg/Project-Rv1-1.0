# Project-RV1 v1.0 — Release Notes

Project-RV1 v1.0 brings hardened multi-era Fortnite preservation across Rust, C++20, .NET 10, and the web companion portal.

## Highlights

- **Hardened Single-Writer Vault (`redb` 2.1):** Serialized writer mutex, versioned schema metadata (`v2`), and automatic `.redb.bak` backup copies before migrations. Offline and Online Multiplayer vaults stay isolated.
- **Multi-Era Support (`OT1` – `v44.10`):** Full `eras.toml` capability matrix paired with `EraCapabilities` guards and SEH-safe multi-pattern reflection probes in `project-r-gameserver`.
- **In-Game Runtime Parity Foundation:** BR Solos/Duos/Trios/Squads (Fill/No-Fill), Zero Build/Reload/OG/Blitz/LiveEvents/Winterfest/Fortnitemares handling, real weapon stats & era-aware map spawn points (`gameplay_data.hpp`), full STW runtime (`stw_runtime.cpp`), and UDP match telemetry back to `project-r-backend`.
- **Self-Hosted Boss/Vendor AI & Local Voice Relay:** Pure-C++20 Behavior-Tree AI (`boss_vendor_ai.hpp`) for Boss/Henchman/Follower combat, keycard drops, and atomic Gold-Bar vendor transactions, plus a zero-dependency HTTP + `/ws/voice` binary Opus/PCM relay (`server/voiceRelay.ts`) with HMAC room tokens and mute/deafen enforcement.
- **Smarter Launcher Diagnostics:** Preflight TCP/UDP port checks (`3551`/`3552`/`3553`/`7777`), DLL size & FNV-1a integrity checks, `eras.toml` validation, `PROJECTR_*` env propagation, strict DLL injection error + `GetExitCodeThread` checking, and crash log bundling.
- **Discord Companion Upgrade:** Admin permission gating (`DISCORD_OWNER_ID`, `PROJECTR_DEV_DISCORD_IDS`, guild `ADMINISTRATOR`), `/chapter` and `/lockout` commands, and an AK47-style 1080×1080 square equipped loadout card renderer.
- **Unified Cosmetic Index (25k+):** Fetches all Fortnite-API sections (`br`, `tracks`, `instruments`, `cars`, `lego`, `legoKits`, `beans`) instead of BR-only, with accurate released counts and per-section/per-category breakdowns.
- **Release Packaging (`build_release.ps1`):** Builds Rust release binaries, .NET 10 backporter, static `/MT` C++20 `ProjectR_GS.dll`, web portal `dist/`, bundles `eras.toml` + docs, generates `SHA256SUMS.txt`, and outputs `Project-RV1-v1.0-Windows-x64.zip`.

## Sites & Links

- **Offline Single-Player Portal:** `http://127.0.0.1:3000` (Backend `127.0.0.1:3551` / XMPP `3552` / Match `7777`)
- **Online Multiplayer / LAN Portal & Voice Relay:** `http://<HOST_IP>:3000` (`ws://<HOST_IP>:3000/ws/voice`)
- **Online Multiplayer (Hosted Shared Portal):** https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app
- **GitHub Repository:** https://github.com/sssssssfhhtgrfeg/Project-RV1

## Honest Exclusions (`[LIVE-SERVICE EXCLUDED]`)

These Epic-proprietary live services are intentionally documented rather than faked with stubs:
- UEFN Island Discovery
- On-Island Creative Phone & Live Devices
- Original Epic-authored Boss / Vendor `.uasset` BT graphs (self-hosted C++20 replacement included)
- Proprietary Vivox / EOS cloud voice SFU servers (self-hosted local voice relay included)

## Quick Build (Windows Release Machine)

```powershell
.\build_release.ps1 -Version "v1.0"
```

See `TROUBLESHOOTING.md` for SHA-256 verification, `.redb.bak` recovery, Chromebook/Linux Wine setup, and PS5 Itemzflow loose-folder instructions.
