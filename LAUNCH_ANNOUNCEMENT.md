# Project-RV1 v1.0 — Release Notes

Project-RV1 v1.0 brings hardened multi-era Fortnite preservation across Rust, C++20, .NET 10, and the web companion portal.

## Highlights

- **Hardened Single-Writer Vault (`redb` 2.1):** Serialized writer mutex, versioned schema metadata (`v2`), and automatic `.redb.bak` backup copies before migrations. Offline and Online Multiplayer vaults stay isolated.
- **Multi-Era Support (`OT1` – `v44.10`):** Full `eras.toml` capability matrix paired with `EraCapabilities` guards and SEH-safe multi-pattern reflection probes in `project-r-gameserver`.
- **In-Game Runtime Parity Foundation:** BR Solos/Duos/Trios/Squads (Fill/No-Fill), Zero Build/Reload/OG/Blitz/LiveEvents/Winterfest/Fortnitemares handling, tactical AI/follower/boss/STW husk waves, full STW runtime (`stw_runtime.cpp`), and UDP match telemetry back to `project-r-backend`.
- **Smarter Launcher Diagnostics:** Preflight TCP/UDP port checks (`3551`/`3552`/`3553`/`7777`), DLL size & FNV-1a integrity checks, `eras.toml` validation, `PROJECTR_*` env propagation, strict DLL injection error + `GetExitCodeThread` checking, and crash log bundling.
- **Discord Companion Upgrade:** Admin permission gating (`DISCORD_OWNER_ID`, `PROJECTR_DEV_DISCORD_IDS`, guild `ADMINISTRATOR`), `/chapter` and `/lockout` commands, and an AK47-style 1080×1080 square equipped loadout card renderer.
- **Release Packaging (`build_release.ps1`):** Builds Rust release binaries, .NET 10 backporter, static `/MT` C++20 `ProjectR_GS.dll`, web portal `dist/`, bundles `eras.toml` + docs, generates `SHA256SUMS.txt`, and outputs `Project-RV1-v1.0-Windows-x64.zip`.

## Honest Exclusions (`[LIVE-SERVICE EXCLUDED]`)

These Epic-proprietary live services are intentionally documented rather than faked with stubs:
- UEFN Island Discovery
- On-Island Creative Phone & Live Devices
- Proprietary Boss / Vendor Behavior-Tree `.uasset` Graphs
- Cloud Voice Media Servers (Vivox / EOS RTC)

## Quick Build (Windows Release Machine)

```powershell
.\build_release.ps1 -Version "v1.0"
```

See `TROUBLESHOOTING.md` for SHA-256 verification, `.redb.bak` recovery, Chromebook/Linux Wine setup, and PS5 Itemzflow loose-folder instructions.
