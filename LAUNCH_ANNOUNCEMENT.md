# Project-RV1 `V.01.20` — Release Notes

Project-RV1 `V.01.20` brings full self-hosted **Fortnite Creative 1.0 (`v7.00`–`v44.10+`)**, opt-in verified launcher updates, and hardened multi-era Fortnite preservation across Rust, C++20, .NET 10, and the web companion portal.

## Sites & Links

- **Online Multiplayer (Hosted Shared Portal):** [https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app)
- **Development Preview Portal:** [https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app](https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app)
- **Offline Single-Player Portal:** `http://127.0.0.1:3000` *(Backend `127.0.0.1:3551` · XMPP `3552` · Match/Creative `7777`)*
- **Online Multiplayer / LAN Portal & Voice Relay:** `http://<HOST_IP>:3000` (`ws://<HOST_IP>:3000/ws/voice`)
- **GitHub Repository & Releases:** [https://github.com/sssssssfhhtgrfeg/Project-RV1](https://github.com/sssssssfhhtgrfeg/Project-RV1)

## Highlights

- **Self-Hosted Fortnite Creative 1.0 (`v7.00` – `v44.10+`):** Cross-era UE4/UE5 reflection bridge, Hub activation with 16 personal portals, On-Island Creative Phone (`WID_CreativeTool`) with Flight & Phase, Prefab/Gallery/Prop spawning, `CreativeDeviceEngine` with top 25 interactive devices and dual event routing (Channels `1–300` & Direct Event Binding), `AFortMinigame` Start/End/Reset loop, build-aware `.pak`/`.utoc` asset scanners in Launcher & Backporter (`scan-creative`), 12-digit `XXXX-XXXX-XXXX` island codes, and isolated `redb 2.1` persistence (`CREATIVE_ISLANDS_TABLE` + `CREATIVE_MNEMONICS_TABLE`).
- **Opt-In Verified Launcher Updater (`Check for Updates`):** User-triggered check against GitHub Releases (`releases/latest`), strictly verifies `SHA256SUMS.txt` before staging updates, and lets players Apply, Skip, or Dismiss cleanly (no silent background patching).
- **Hardened Single-Writer Vault (`redb` 2.1):** Serialized writer mutex, versioned schema metadata (`v3`), and automatic `.redb.bak` backup copies before migrations. Offline and Online Multiplayer vaults stay isolated.
- **Multi-Era Support (`OT1` – `v44.10+`):** Full `eras.toml` capability matrix (`creative_v1`, `creative_event_mode`) paired with `EraCapabilities` guards and SEH-safe multi-pattern reflection probes in `project-r-gameserver`.
- **In-Game Runtime Parity Foundation:** BR Solos/Duos/Trios/Squads (Fill/No-Fill), Zero Build/Reload/OG/Blitz/LiveEvents/Winterfest/Fortnitemares handling, real weapon stats & era-aware map spawn points (`gameplay_data.hpp`), full STW runtime (`stw_runtime.cpp`), and UDP match telemetry back to `project-r-backend`.
- **Self-Hosted Boss/Vendor AI & Local Voice Relay:** Pure-C++20 Behavior-Tree AI (`boss_vendor_ai.hpp`) for Boss/Henchman/Follower combat, keycard drops, and atomic Gold-Bar vendor transactions, plus a zero-dependency HTTP + `/ws/voice` binary Opus/PCM relay (`server/voiceRelay.ts`) with HMAC room tokens and mute/deafen enforcement.
- **Smarter Launcher Diagnostics:** Preflight TCP/UDP port checks (`3551`/`3552`/`3553`/`7777`), DLL size & FNV-1a integrity checks, `eras.toml` validation, `PROJECTR_*` env propagation, strict DLL injection error + `GetExitCodeThread` checking, and crash log bundling.
- **Discord Companion Upgrade:** Admin permission gating (`DISCORD_OWNER_ID`, `PROJECTR_DEV_DISCORD_IDS`, guild `ADMINISTRATOR`), `/chapter` and `/lockout` commands, and an AK47-style 1080×1080 square equipped loadout card renderer.
- **Unified Cosmetic Index (25k+):** Fetches all Fortnite-API sections (`br`, `tracks`, `instruments`, `cars`, `lego`, `legoKits`, `beans`) instead of BR-only, with accurate released counts and per-section/per-category breakdowns.
- **Release Packaging (`build_release.ps1`):** Builds Rust release binaries, .NET 10 backporter, static `/MT` C++20 `ProjectR_GS.dll`, web portal `dist/`, bundles `eras.toml` + docs, generates `SHA256SUMS.txt`, and outputs platform release archives.

## Honest Exclusions (`[LIVE-SERVICE EXCLUDED]`)

These Epic-proprietary live services remain documented rather than faked with stubs:
- UEFN Island Discovery & CDN
- Original Epic-authored Boss / Vendor `.uasset` BT graphs (self-hosted C++20 replacement included)
- Proprietary Vivox / EOS cloud voice SFU servers (self-hosted local voice relay included)

## Quick Build (Windows Release Machine)

```powershell
.\build_release.ps1 -Version "V.01.20"
```

See `TROUBLESHOOTING.md` for SHA-256 verification, `.redb.bak` recovery, Chromebook/Linux Wine setup, and PS5 Itemzflow loose-folder instructions.
