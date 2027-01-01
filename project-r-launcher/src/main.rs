mod creative_scanner;
mod http_client;
mod portal_sync;
mod setup;
mod updater;
mod verify;

use eframe::egui;
use http_client::{http_request, http_request_with_timeout};
use portal_sync::{
    default_portal_url, fetch_portal_snapshot, normalize_portal_url, post_portal_hybrid_action,
    push_portal_config, sync_snapshot_to_rust_backend, trigger_portal_preset, PortalVaultSnapshot,
};
use project_r_shared::{
    is_supported_build_version, supported_season_presets, FnggImportRequest, FnggImportSource,
    ProgressionMode, ProjectRConfig, RaikaSource, RaikaSyncRequest, TargetDevicePlatform,
};
use setup::{
    detect_version_from_folder, export_device_bridge_bundle, launch_offline_session,
    prepare_build_folder_for_device, PlaylistOption,
};
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::{mpsc, Arc, Mutex};
use updater::{
    check_github_latest_release, download_verify_and_stage_update, launcher_install_dir,
    spawn_staged_apply_helper, write_skipped_tag, AvailableUpdate, StagedUpdateInfo,
    UpdateCheckOutcome, UpdaterEvent, GITHUB_LATEST_RELEASE_API, PROJECTR_RELEASE_TAG,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LauncherTab {
    PlaySetup,
    PortalSync,
    AdminLocker,
    Connections,
    LockerCard,
    ShopAiStudio,
    BackportStudio,
    SecurityShield,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RaikaImportTab {
    ApiSync,
    JsonUpload,
}

const RAIKA_BUILD_OPTIONS: &[&str] = &[
    "14.60", "17.50", "20.40", "24.40", "27.00", "31.40", "33.00", "40.00", "44.10",
];

#[derive(Debug, Clone)]
enum UpdateBannerState {
    Hidden,
    Available {
        info: AvailableUpdate,
        previously_skipped: bool,
    },
    Downloading {
        tag_name: String,
    },
    StagedReady(StagedUpdateInfo),
    Error(String),
}

struct ProjectRLauncherApp {
    config: ProjectRConfig,
    active_tab: LauncherTab,
    build_folder: String,
    target_version: String,
    selected_playlist: PlaylistOption,
    bot_count: u32,
    progression_mode: ProgressionMode,
    peely_percent: u32,
    scratched_8ball_percent: u32,
    vbucks_input: String,
    grant_template_input: String,
    pak_source_input: String,
    admin_secret_input: String,
    inject_gameserver: bool,
    status_log: String,
    shop_catalog_preview: String,
    shield_status_preview: String,
    backend_child: Option<Child>,
    bot_child: Option<Child>,
    client_child: Option<Child>,
    remote_rx: mpsc::Receiver<serde_json::Value>,
    updater_tx: mpsc::Sender<UpdaterEvent>,
    updater_rx: mpsc::Receiver<UpdaterEvent>,
    update_check_in_flight: bool,
    update_banner: UpdateBannerState,
    target_device: TargetDevicePlatform,
    lan_host_ip: String,
    session_mode: String,
    portal_url: String,
    portal_poll_url: Arc<Mutex<String>>,
    portal_rx: mpsc::Receiver<PortalVaultSnapshot>,
    portal_snapshot: PortalVaultSnapshot,
    portal_sync_status: String,
    auto_sync_from_portal: bool,
    auto_handle_portal_actions: bool,
    last_handled_portal_updated_at: String,
    initial_portal_poll_done: bool,
    raika_tab: RaikaImportTab,
    raika_query: String,
    raika_json_path: String,
    raika_json_text: String,
    raika_overwrite: bool,
    raika_build: String,
    raika_result: String,
    fngg_url: String,
    fngg_json_path: String,
    fngg_overwrite: bool,
    fngg_build: String,
    fngg_result: String,
    fngg_export_result: String,
    locker_category: String,
    locker_sort: String,
    locker_columns: String,
    locker_show_names: bool,
    locker_show_badges: bool,
    locker_show_variants: bool,
    locker_result: String,
    locker_preview: Option<egui::TextureHandle>,
    locker_png_bytes: Vec<u8>,
}

impl ProjectRLauncherApp {
    fn new(ctx: egui::Context) -> Self {
        let config = ProjectRConfig::load_or_default(Path::new("ProjectR.toml"));
        let (remote_tx, remote_rx) = mpsc::channel();
        let (updater_tx, updater_rx) = mpsc::channel();
        let (portal_tx, portal_rx) = mpsc::channel();
        let portal_url = default_portal_url();
        let portal_poll_url = Arc::new(Mutex::new(portal_url.clone()));
        let portal_poll_url_bg = Arc::clone(&portal_poll_url);
        let portal_ctx = ctx.clone();
        std::thread::spawn(move || {
            if let Ok(initial) = fetch_portal_snapshot(&portal_url) {
                if portal_tx.send(initial).is_ok() {
                    portal_ctx.request_repaint();
                }
            }
            loop {
                std::thread::sleep(std::time::Duration::from_secs(3));
                let current_url = portal_poll_url_bg
                    .lock()
                    .map(|g| g.clone())
                    .unwrap_or_else(|_| default_portal_url());
                if let Ok(snap) = fetch_portal_snapshot(&current_url) {
                    if portal_tx.send(snap).is_err() {
                        break;
                    }
                    portal_ctx.request_repaint();
                }
            }
        });

        let poll_addr = config.admin_addr();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            if let Ok(reply) = http_request_with_timeout(
                &poll_addr,
                "GET",
                "/api/projectr/launcher/remote",
                None,
                std::time::Duration::from_millis(150),
            ) {
                if reply.status == 200 {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&reply.body) {
                        if val["pending_action"].as_str().is_some() {
                            if remote_tx.send(val).is_err() {
                                break;
                            }
                            ctx.request_repaint();
                        }
                    }
                }
            }
        });
        Self {
            progression_mode: config.project.progression_mode,
            target_device: config.platform.target_device,
            lan_host_ip: config.platform.lan_host_ip.clone(),
            session_mode: if config.project.mode.to_ascii_lowercase().contains("online") {
                "online_multiplayer".to_string()
            } else {
                "offline_single_player".to_string()
            },
            config,
            active_tab: LauncherTab::PlaySetup,
            build_folder: r"C:\Games\Fortnite_44.10".to_string(),
            target_version: "44.10".to_string(),
            selected_playlist: PlaylistOption::BattleRoyale,
            bot_count: 99,
            peely_percent: 100,
            scratched_8ball_percent: 100,
            vbucks_input: "13500".to_string(),
            grant_template_input: "AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider"
                .to_string(),
            pak_source_input: r"C:\Program Files\Epic Games\Fortnite\FortniteGame\Content\Paks"
                .to_string(),
            admin_secret_input: String::new(),
            inject_gameserver: true,
            status_log: "Ready. Select Desktop, Gaming Laptop, Handheld, Linux Desktop, Chromebook, Mac (M1–M6+), Xbox Dev Mode, or PS5."
                .to_string(),
            shop_catalog_preview: "Click 'Refresh ShopAI Rotation' to inspect today's 24h catalog."
                .to_string(),
            shield_status_preview: "Click 'Query Shield Integrity' to inspect ProjectR-Shield."
                .to_string(),
            backend_child: None,
            bot_child: None,
            client_child: None,
            remote_rx,
            updater_tx,
            updater_rx,
            update_check_in_flight: false,
            update_banner: UpdateBannerState::Hidden,
            portal_url: default_portal_url(),
            portal_poll_url,
            portal_rx,
            portal_snapshot: PortalVaultSnapshot::default(),
            portal_sync_status: "Waiting for Web Portal (http://127.0.0.1:3000) or ProjectR_Data/portal_vault.json...".to_string(),
            auto_sync_from_portal: true,
            auto_handle_portal_actions: true,
            last_handled_portal_updated_at: String::new(),
            initial_portal_poll_done: false,
            raika_tab: RaikaImportTab::ApiSync,
            raika_query: String::new(),
            raika_json_path: String::new(),
            raika_json_text: String::new(),
            raika_overwrite: false,
            raika_build: "14.60".to_string(),
            raika_result: String::new(),
            fngg_url: String::new(),
            fngg_json_path: String::new(),
            fngg_overwrite: false,
            fngg_build: "14.60".to_string(),
            fngg_result: String::new(),
            fngg_export_result: String::new(),
            locker_category: "all".to_string(),
            locker_sort: "rarity_desc".to_string(),
            locker_columns: String::new(),
            locker_show_names: true,
            locker_show_badges: true,
            locker_show_variants: true,
            locker_result: String::new(),
            locker_preview: None,
            locker_png_bytes: Vec::new(),
        }
    }

    fn start_manual_update_check(&mut self, ctx: &egui::Context) {
        if self.update_check_in_flight {
            return;
        }
        self.update_check_in_flight = true;
        self.status_log = format!(
            "Checking GitHub Releases for updates newer than {PROJECTR_RELEASE_TAG}..."
        );
        let tx = self.updater_tx.clone();
        let ctx_clone = ctx.clone();
        let base_dir = PathBuf::from(".");
        std::thread::spawn(move || {
            let result = check_github_latest_release(
                PROJECTR_RELEASE_TAG,
                GITHUB_LATEST_RELEASE_API,
                &base_dir,
            );
            let _ = tx.send(UpdaterEvent::Checked(result));
            ctx_clone.request_repaint();
        });
    }

    fn start_verified_update_download(&mut self, info: AvailableUpdate, ctx: &egui::Context) {
        self.update_banner = UpdateBannerState::Downloading {
            tag_name: info.tag_name.clone(),
        };
        self.status_log = format!(
            "Downloading {} & SHA256SUMS.txt for verification...",
            info.asset_name
        );
        let tx = self.updater_tx.clone();
        let ctx_clone = ctx.clone();
        let base_dir = PathBuf::from(".");
        let install_dir = launcher_install_dir();
        std::thread::spawn(move || {
            let result = download_verify_and_stage_update(&info, &base_dir, &install_dir);
            let _ = tx.send(UpdaterEvent::Downloaded(result));
            ctx_clone.request_repaint();
        });
    }

    fn poll_updater_events(&mut self) {
        while let Ok(evt) = self.updater_rx.try_recv() {
            match evt {
                UpdaterEvent::Checked(Ok(UpdateCheckOutcome::UpToDate {
                    current_tag,
                    latest_tag,
                })) => {
                    self.update_check_in_flight = false;
                    self.update_banner = UpdateBannerState::Hidden;
                    self.status_log = format!(
                        "Up to date: running {current_tag} (latest release on GitHub: {latest_tag})."
                    );
                }
                UpdaterEvent::Checked(Ok(UpdateCheckOutcome::UpdateAvailable(info))) => {
                    self.update_check_in_flight = false;
                    self.status_log = format!(
                        "Update {} available (running {}). Review notes to download or skip.",
                        info.tag_name, PROJECTR_RELEASE_TAG
                    );
                    self.update_banner = UpdateBannerState::Available {
                        info,
                        previously_skipped: false,
                    };
                }
                UpdaterEvent::Checked(Ok(UpdateCheckOutcome::Skipped(info))) => {
                    self.update_check_in_flight = false;
                    self.status_log = format!(
                        "Release {} was previously skipped; shown below if you want to install it now.",
                        info.tag_name
                    );
                    self.update_banner = UpdateBannerState::Available {
                        info,
                        previously_skipped: true,
                    };
                }
                UpdaterEvent::Checked(Err(err)) => {
                    self.update_check_in_flight = false;
                    self.status_log = format!("[Updater] {err}");
                    self.update_banner = UpdateBannerState::Error(err);
                }
                UpdaterEvent::Downloaded(Ok(staged)) => {
                    self.status_log = staged.instructions.clone();
                    self.update_banner = UpdateBannerState::StagedReady(staged);
                }
                UpdaterEvent::Downloaded(Err(err)) => {
                    self.status_log = format!("[Updater verification failed] {err}");
                    self.update_banner = UpdateBannerState::Error(err);
                }
            }
        }
    }

    fn trigger_creative_asset_scan(&mut self, source_path: &str) {
        let catalogs_dir = PathBuf::from("ProjectR_Data").join("Catalogs");
        match creative_scanner::scan_creative_assets_for_build(
            source_path,
            &self.target_version,
            &catalogs_dir,
        ) {
            Ok((manifest, out_path)) => {
                self.status_log = format!(
                    "Creative scan ({}): {} assets indexed across {} .pak + {} .utoc -> {}",
                    manifest.build_label,
                    manifest.entries.len(),
                    manifest.pak_files_scanned,
                    manifest.utoc_files_scanned,
                    out_path.display()
                );
            }
            Err(err) => {
                self.status_log = format!("Creative scan failed: {err}");
            }
        }
    }

    fn stop_session(&mut self) {
        for child_opt in [&mut self.client_child, &mut self.bot_child, &mut self.backend_child] {
            if let Some(ref mut child) = child_opt {
                let _ = child.kill();
                let _ = child.wait();
            }
            *child_opt = None;
        }
        let addr = self.config.admin_addr();
        let _ = http_request(
            &addr,
            "POST",
            "/api/projectr/launcher/remote",
            Some("{\"action\":\"clear\",\"session_active\":false}"),
        );
        self.status_log = "Stopped Backend, Discord Bot, and Client session.".to_string();
    }

    fn start_session_with_current(&mut self) {
        // Refresh the local vault file and push the four portal toggles to the local backend
        // before the client process starts (it receives PROJECTR_PORTAL_SYNC_JSON from it).
        self.sync_portal_to_backend_now();
        self.config.platform.target_device = self.target_device;
        self.config.platform.lan_host_ip = self.lan_host_ip.clone();
        self.config.platform.lan_bridge_enabled = self.target_device.requires_lan_bridge();
        let body = format!("{{\"build_version\":\"{}\"}}", self.target_version);
        self.post_admin("/api/projectr/admin/season", &body);
        match launch_offline_session(
            Path::new(&self.build_folder),
            &self.target_version,
            self.selected_playlist,
            self.bot_count,
            self.inject_gameserver,
            &self.session_mode,
            &self.config,
        ) {
            Ok((children, msg)) => {
                if children.backend.is_some() {
                    self.backend_child = children.backend;
                }
                if children.bot.is_some() {
                    self.bot_child = children.bot;
                }
                if children.client.is_some() {
                    self.client_child = children.client;
                }
                let remote_sync = serde_json::json!({
                    "action": "clear",
                    "build_version": self.target_version,
                    "playlist_id": self.selected_playlist.playlist_id(),
                    "bot_count": self.bot_count,
                    "inject_gameserver": self.inject_gameserver,
                    "target_device": self.target_device,
                    "lan_host_ip": self.lan_host_ip,
                    "session_active": true
                })
                .to_string();
                let addr = self.config.admin_addr();
                let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some(&remote_sync));
                self.status_log = msg;
            }
            Err(err) => self.status_log = err,
        }
    }

    fn poll_remote_discord_command(&mut self) {
        let addr = self.config.admin_addr();
        while let Ok(val) = self.remote_rx.try_recv() {
            let Some(action) = val["pending_action"].as_str() else {
                continue;
            };
            if let Some(ver) = val["build_version"].as_str() {
                if is_supported_build_version(ver) {
                    self.target_version = ver.to_string();
                }
            }
            if let Some(bots) = val["bot_count"].as_u64() {
                self.bot_count = (bots as u32).min(99);
            }
            if let Some(pl) = val["playlist_id"].as_str() {
                if let Some(found) = PlaylistOption::all().iter().copied().find(|p| p.playlist_id() == pl) {
                    self.selected_playlist = found;
                }
            }
            if let Some(dev_str) = val["target_device"].as_str() {
                if let Some(dev) = TargetDevicePlatform::parse(dev_str) {
                    self.target_device = dev;
                }
            }
            if let Some(ip) = val["lan_host_ip"].as_str() {
                if !ip.trim().is_empty() {
                    self.lan_host_ip = ip.trim().to_string();
                }
            }
            if let Some(mode) = val["session_mode"].as_str() {
                self.session_mode = if mode.to_ascii_lowercase().contains("online") {
                    "online_multiplayer".to_string()
                } else {
                    "offline_single_player".to_string()
                };
            }
            if let Some(gs) = val["inject_gameserver"].as_bool() {
                self.inject_gameserver = gs;
            }
            if let Some(folder) = val["build_folder"].as_str() {
                if !folder.trim().is_empty() {
                    self.build_folder = folder.trim().to_string();
                }
            }
            if let Some(paks) = val["pak_source_path"].as_str() {
                if !paks.trim().is_empty() {
                    self.pak_source_input = paks.trim().to_string();
                }
            }
            match action {
                "prepare" => {
                    let res = prepare_build_folder_for_device(
                        Path::new(&self.build_folder),
                        &self.target_version,
                        self.target_device,
                    );
                    self.status_log = match res {
                        Ok(m) => format!("[Discord /launcher prepare] {m}"),
                        Err(e) => format!("[Discord /launcher prepare error] {e}"),
                    };
                    let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some("{\"action\":\"clear\"}"));
                }
                "launch" => {
                    self.start_session_with_current();
                }
                "stop" => {
                    self.stop_session();
                }
                "backport" => {
                    self.run_backporter_default();
                    let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some("{\"action\":\"clear\"}"));
                }
                "scan_creative" => {
                    let paks = self.pak_source_input.clone();
                    self.trigger_creative_asset_scan(&paks);
                    let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some("{\"action\":\"clear\"}"));
                }
                "apply_settings" => {
                    self.status_log = "[Web Portal] Applied launcher settings.".to_string();
                    let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some("{\"action\":\"clear\"}"));
                }
                "detect_version" => {
                    if let Some(ver) = detect_version_from_folder(Path::new(&self.build_folder)) {
                        self.target_version = ver.clone();
                        self.status_log = format!("Detected v{ver} from folder path.");
                        self.push_portal_now();
                    } else {
                        self.status_log = "Could not detect version from folder name; choose from preset dropdown or type Custom.".to_string();
                    }
                    let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some("{\"action\":\"clear\"}"));
                }
                "export_device" => {
                    match export_device_bridge_bundle(
                        self.target_device,
                        &self.lan_host_ip,
                        &self.target_version,
                        &self.config,
                    ) {
                        Ok(m) => self.status_log = m,
                        Err(e) => self.status_log = format!("Export device config failed: {e}"),
                    }
                    let _ = http_request(&addr, "POST", "/api/projectr/launcher/remote", Some("{\"action\":\"clear\"}"));
                }
                _ => {}
            }
        }
    }

    fn run_backporter_default(&mut self) {
        let exe_dir = env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()))
            .unwrap_or_else(|| PathBuf::from("."));
        let candidate_exe = exe_dir.join("project-r-backporter.exe");
        let output = if candidate_exe.exists() {
            Command::new(candidate_exe)
                .args(["--paks", &self.pak_source_input, "--out", "ProjectR_Data\\~mods"])
                .output()
        } else {
            Command::new("dotnet")
                .args([
                    "run",
                    "--project",
                    "project-r-backporter/project-r-backporter.csproj",
                    "--",
                    "--paks",
                    &self.pak_source_input,
                    "--out",
                    "ProjectR_Data\\~mods",
                ])
                .output()
        };
        match output {
            Ok(out) => {
                self.status_log = format!(
                    "Backporter exit={}: {}",
                    out.status,
                    String::from_utf8_lossy(&out.stdout)
                );
            }
            Err(e) => self.status_log = format!("Backporter invocation failed: {e}"),
        }
    }

    fn apply_portal_snapshot_to_ui(&mut self, snap: PortalVaultSnapshot) {
        if is_supported_build_version(&snap.build_version) {
            self.target_version = snap.build_version.clone();
        }
        self.progression_mode = if snap.progression_mode == "progression" {
            ProgressionMode::Progression
        } else {
            ProgressionMode::UnlockAll
        };
        self.vbucks_input = snap.vbucks.to_string();
        self.bot_count = snap.bot_count.min(99);
        if let Some(found) = PlaylistOption::all()
            .iter()
            .copied()
            .find(|p| p.playlist_id() == snap.playlist_id)
        {
            self.selected_playlist = found;
        }
        if let Some(dev) = TargetDevicePlatform::parse(&snap.target_device) {
            self.target_device = dev;
        }
        if !snap.lan_host_ip.trim().is_empty() {
            self.lan_host_ip = snap.lan_host_ip.trim().to_string();
        }
        self.session_mode = if snap.session_mode.to_ascii_lowercase().contains("online") {
            "online_multiplayer".to_string()
        } else {
            "offline_single_player".to_string()
        };
        self.inject_gameserver = snap.inject_gameserver;
        if !snap.build_folder.trim().is_empty() {
            self.build_folder = snap.build_folder.trim().to_string();
        }
        if !snap.pak_source_path.trim().is_empty() {
            self.pak_source_input = snap.pak_source_path.trim().to_string();
        }
        self.portal_sync_status = format!(
            "Synced via {} ({}) | v{} | {} | {} Crowns | {}",
            snap.source_label,
            if snap.updated_at.is_empty() {
                "ready"
            } else {
                snap.updated_at.as_str()
            },
            snap.build_version,
            snap.display_name,
            snap.victory_crowns,
            snap.ranked_rank
        );
        self.portal_snapshot = snap;
    }

    fn pull_portal_now(&mut self) {
        let url = self.portal_url.clone();
        match fetch_portal_snapshot(&url) {
            Ok(snap) => {
                self.last_handled_portal_updated_at = snap.updated_at.clone();
                self.apply_portal_snapshot_to_ui(snap);
                self.status_log = format!("[Portal Sync] {}", self.portal_sync_status);
            }
            Err(err) => {
                self.portal_sync_status = format!("Sync failed: {err}");
                self.status_log = format!("[Portal Sync Error] {err}");
            }
        }
    }

    fn push_portal_now(&mut self) {
        self.portal_snapshot.build_version = self.target_version.clone();
        self.portal_snapshot.progression_mode = match self.progression_mode {
            ProgressionMode::Progression => "progression".to_string(),
            ProgressionMode::UnlockAll => "unlock_all".to_string(),
        };
        if let Ok(vb) = self.vbucks_input.trim().parse::<i64>() {
            self.portal_snapshot.vbucks = vb;
        }
        if self.portal_snapshot.target_device != "switch2_party_bridge" {
            self.portal_snapshot.target_device = self.target_device.id().to_string();
        }
        self.portal_snapshot.lan_host_ip = self.lan_host_ip.clone();
        self.portal_snapshot.playlist_id = self.selected_playlist.playlist_id().to_string();
        self.portal_snapshot.bot_count = self.bot_count;

        let url = self.portal_url.clone();
        let snap = self.portal_snapshot.clone();
        match push_portal_config(&url, &snap) {
            Ok(updated) => {
                self.last_handled_portal_updated_at = updated.updated_at.clone();
                self.apply_portal_snapshot_to_ui(updated);
                self.status_log = "[Portal Sync] Saved launcher & creator settings to Web Portal.".to_string();
            }
            Err(err) => {
                self.portal_sync_status = format!("Push failed: {err}");
                self.status_log = format!("[Portal Push Error] {err}");
            }
        }
    }

    fn sync_portal_to_backend_now(&mut self) {
        let http_addr = self.config.http_addr();
        let admin_addr = self.config.admin_addr();
        let secret = self.admin_secret_input.clone();
        let snap = self.portal_snapshot.clone();
        match sync_snapshot_to_rust_backend(&http_addr, &admin_addr, &secret, &snap) {
            Ok(msg) => self.status_log = format!("[Portal -> Backend] {msg}"),
            Err(err) => self.status_log = format!("[Portal -> Backend] {err}"),
        }
    }

    fn apply_portal_preset_now(&mut self, preset_id: &str) {
        let url = self.portal_url.clone();
        match trigger_portal_preset(&url, preset_id) {
            Ok(updated) => {
                self.last_handled_portal_updated_at = updated.updated_at.clone();
                self.apply_portal_snapshot_to_ui(updated);
                self.sync_portal_to_backend_now();
                self.status_log = format!("[Portal Preset] Loaded {preset_id} from Web Portal.");
            }
            Err(err) => {
                self.portal_sync_status = format!("Preset failed: {err}");
                self.status_log = format!("[Portal Preset Error] {err}");
            }
        }
    }

    fn poll_portal_updates(&mut self) {
        while let Ok(snap) = self.portal_rx.try_recv() {
            let is_new_change = !snap.updated_at.is_empty()
                && snap.updated_at != self.last_handled_portal_updated_at;
            let was_initialized = self.initial_portal_poll_done;
            self.initial_portal_poll_done = true;

            if self.auto_sync_from_portal {
                self.apply_portal_snapshot_to_ui(snap.clone());
            } else {
                self.portal_sync_status = format!(
                    "Connected via {} ({})",
                    snap.source_label, snap.updated_at
                );
            }

            if was_initialized && is_new_change && self.auto_handle_portal_actions {
                self.last_handled_portal_updated_at = snap.updated_at.clone();
                let pending = snap
                    .secondary_launcher_pending_action
                    .as_deref()
                    .or(snap.launcher_pending_action.as_deref())
                    .unwrap_or("");
                match pending {
                    "prepare" => {
                        match prepare_build_folder_for_device(
                            Path::new(&self.build_folder),
                            &self.target_version,
                            self.target_device,
                        ) {
                            Ok(m) => self.status_log = format!("[Portal prepare] {m}"),
                            Err(e) => self.status_log = format!("[Portal prepare error] {e}"),
                        }
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "launch" => {
                        self.sync_portal_to_backend_now();
                        self.start_session_with_current();
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "stop" => {
                        self.stop_session();
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "bypass" => {
                        self.sync_portal_to_backend_now();
                        self.status_log = "[Portal Sync] Applied Web Portal bypass/loadout sync to local backend.".to_string();
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "backport" => {
                        self.run_backporter_default();
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "scan_creative" => {
                        let paks = self.pak_source_input.clone();
                        self.trigger_creative_asset_scan(&paks);
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "detect_version" => {
                        if let Some(ver) = detect_version_from_folder(Path::new(&self.build_folder)) {
                            self.target_version = ver.clone();
                            self.status_log = format!("Detected v{ver} from folder path.");
                            self.push_portal_now();
                        } else {
                            self.status_log = "Could not detect version from folder name; choose from preset dropdown or type Custom.".to_string();
                        }
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    "export_device" => {
                        match export_device_bridge_bundle(
                            self.target_device,
                            &self.lan_host_ip,
                            &self.target_version,
                            &self.config,
                        ) {
                            Ok(m) => self.status_log = m,
                            Err(e) => self.status_log = format!("Export device config failed: {e}"),
                        }
                        let _ = post_portal_hybrid_action(&self.portal_url, "status");
                    }
                    _ => {}
                }
            } else if !was_initialized && !snap.updated_at.is_empty() {
                self.last_handled_portal_updated_at = snap.updated_at.clone();
            }
        }
    }

    fn raika_portal_account_id(&self) -> String {
        if let Ok(raw) = std::fs::read_to_string("ProjectR_Data/portal_vault.json") {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(id) = value["accountId"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    return id.to_string();
                }
            }
        }
        "ProjectR_Offline_Account".to_string()
    }

    fn raika_admin_secret(&self) -> String {
        let input = self.admin_secret_input.trim();
        if !input.is_empty() {
            return input.to_string();
        }
        env::var("PROJECTR_ADMIN_SECRET")
            .unwrap_or_default()
            .trim()
            .to_string()
    }

    fn raika_load_json_file(&mut self) {
        let path = self.raika_json_path.trim().to_string();
        if path.is_empty() {
            self.raika_result = "Enter a path to a Raika .json file first.".to_string();
            return;
        }
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                if text.len() > 10 * 1024 * 1024 {
                    self.raika_result = "Raika JSON files must be 10 MB or smaller.".to_string();
                    return;
                }
                match serde_json::from_str::<serde_json::Value>(&text) {
                    Ok(_) => {
                        let len = text.len();
                        self.raika_json_text = text;
                        self.raika_result = format!("Loaded {path} ({len} bytes). Ready to import.");
                    }
                    Err(e) => {
                        self.raika_result = format!("File is not valid JSON: {e}");
                    }
                }
            }
            Err(e) => {
                self.raika_result = format!("Could not read {path}: {e}");
            }
        }
    }

    fn raika_import_now(&mut self) {
        let source = match self.raika_tab {
            RaikaImportTab::ApiSync => {
                let query = self.raika_query.trim().to_string();
                if !query.is_empty() && !query.starts_with("chk_") {
                    self.raika_result = "Raika creates one-time Epic OAuth checks. Leave the check ID blank to start a new check, or paste a chk_... check ID.".to_string();
                    return;
                }
                RaikaSource::ApiLookup {
                    query,
                    authorization_code: None,
                }
            }
            RaikaImportTab::JsonUpload => {
                let mut text = self.raika_json_text.trim().to_string();
                if text.is_empty() && !self.raika_json_path.trim().is_empty() {
                    match std::fs::read_to_string(self.raika_json_path.trim()) {
                        Ok(file_text) => {
                            self.raika_json_text = file_text.clone();
                            text = file_text.trim().to_string();
                        }
                        Err(e) => {
                            self.raika_result = format!("Could not read JSON file: {e}");
                            return;
                        }
                    }
                }
                if text.is_empty() {
                    self.raika_result =
                        "Load a Raika .json file or paste JSON text first.".to_string();
                    return;
                }
                if text.len() > 10 * 1024 * 1024 {
                    self.raika_result = "Raika JSON payloads are limited to 10 MB.".to_string();
                    return;
                }
                let payload: serde_json::Value = match serde_json::from_str(&text) {
                    Ok(v) => v,
                    Err(e) => {
                        self.raika_result = format!("JSON is invalid: {e}");
                        return;
                    }
                };
                RaikaSource::RawJson { payload }
            }
        };
        let mut build = self.raika_build.trim().to_string();
        if build.is_empty() {
            build = "14.60".to_string();
        }
        if !is_supported_build_version(&build) {
            self.raika_result = format!("Unsupported target build `{build}`.");
            return;
        }
        let request = RaikaSyncRequest {
            source,
            overwrite: self.raika_overwrite,
            target_build: Some(build),
            grant_variants: true,
            images: None,
        };
        let body = match serde_json::to_value(&request) {
            Ok(v) => v,
            Err(e) => {
                self.raika_result = format!("Could not serialize Raika request: {e}");
                return;
            }
        };
        let account_id = self.raika_portal_account_id();
        let url = format!(
            "http://{}/api/project/accounts/{}/connectors/raika",
            self.config.admin_addr(),
            account_id
        );
        let secret = self.raika_admin_secret();
        let client = match reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(25))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                self.raika_result = format!("Could not create HTTP client: {e}");
                return;
            }
        };
        let mut req = client.post(&url).json(&body);
        if !secret.is_empty() {
            req = req.header("X-ProjectR-Admin-Secret", &secret);
        }
        match req.send() {
            Ok(resp) => {
                let status = resp.status();
                let parsed: serde_json::Value = resp.json().unwrap_or_else(|_| serde_json::json!({}));
                if status.as_u16() == 202 {
                    let check_id = parsed["check_id"].as_str().unwrap_or("");
                    let auth_url = parsed["auth_url"].as_str().unwrap_or("");
                    let raika_status = parsed["raika_status"].as_str().unwrap_or("waiting_auth");
                    let expires = parsed["auth_expires_at"].as_str().unwrap_or("");
                    if !check_id.is_empty() {
                        self.raika_query = check_id.to_string();
                        self.raika_tab = RaikaImportTab::ApiSync;
                    }
                    self.raika_result = format!(
                        "Epic authorization required ({raika_status}).\nCheck ID: {check_id}\nAuthorization URL: {auth_url}\nExpires: {expires}\nOpen the authorization link and approve the check, then click Start / Import Raika Check again with the check ID."
                    );
                } else if status.is_success() {
                    let imported = parsed["imported_count"].as_u64().unwrap_or(0);
                    let duplicates = parsed["duplicate_count"].as_u64().unwrap_or(0);
                    let skipped = parsed["skipped_incompatible_count"].as_u64().unwrap_or(0);
                    let rvn = parsed["profile_revision"].as_i64().unwrap_or(0);
                    let source_used = parsed["source_used"].as_str().unwrap_or("unknown");
                    let mut categories: Vec<(String, u64)> = parsed["category_breakdown"]
                        .as_object()
                        .map(|map| {
                            map.iter()
                                .map(|(k, v)| (k.clone(), v.as_u64().unwrap_or(0)))
                                .collect()
                        })
                        .unwrap_or_default();
                    categories.sort_by(|a, b| a.0.cmp(&b.0));
                    let breakdown = if categories.is_empty() {
                        "none".to_string()
                    } else {
                        categories
                            .into_iter()
                            .map(|(k, v)| format!("{k}: {v}"))
                            .collect::<Vec<_>>()
                            .join(", ")
                    };
                    self.raika_result = format!(
                        "Raika import complete ({source_used}): imported {imported}, duplicates {duplicates}, incompatible skipped {skipped}, new RVN {rvn}.\nCategories: {breakdown}"
                    );
                } else {
                    let error = parsed["error"]
                        .as_str()
                        .unwrap_or("Raika import failed.");
                    let code = parsed["code"].as_str().unwrap_or("");
                    let retry = parsed["retry_after"].as_str().unwrap_or("");
                    self.raika_result = format!(
                        "Raika import failed (HTTP {}): {error}{}{}",
                        status.as_u16(),
                        if code.is_empty() { String::new() } else { format!(" [code: {code}]") },
                        if retry.is_empty() { String::new() } else { format!(" (retry after {retry}s)") }
                    );
                }
            }
            Err(e) => {
                self.raika_result = format!(
                    "Backend offline or Raika request failed: {e}. Start ProjectR-Backend and try again."
                );
            }
        }
    }

    fn fngg_import_now(&mut self) {
        let url = self.fngg_url.trim().to_string();
        let path = self.fngg_json_path.trim().to_string();
        let source = if !url.is_empty() {
            FnggImportSource::LockerUrl { url }
        } else if !path.is_empty() {
            match std::fs::read_to_string(&path) {
                Ok(text) => {
                    if text.len() > 5 * 1024 * 1024 {
                        self.fngg_result = "Fortnite.GG JSON files must be 5 MB or smaller.".to_string();
                        return;
                    }
                    match serde_json::from_str::<serde_json::Value>(&text) {
                        Ok(payload) => FnggImportSource::FnggJson { payload },
                        Err(e) => {
                            self.fngg_result = format!("File is not valid JSON: {e}");
                            return;
                        }
                    }
                }
                Err(e) => {
                    self.fngg_result = format!("Could not read {path}: {e}");
                    return;
                }
            }
        } else {
            self.fngg_result = "Enter a Fortnite.GG locker URL or a .json file path first.".to_string();
            return;
        };
        let mut build = self.fngg_build.trim().to_string();
        if build.is_empty() {
            build = "14.60".to_string();
        }
        if !is_supported_build_version(&build) {
            self.fngg_result = format!("Unsupported target build `{build}`.");
            return;
        }
        let request = FnggImportRequest {
            source,
            overwrite: self.fngg_overwrite,
            target_build: Some(build),
            grant_variants: true,
        };
        let body = match serde_json::to_value(&request) {
            Ok(v) => v,
            Err(e) => {
                self.fngg_result = format!("Could not serialize Fortnite.GG request: {e}");
                return;
            }
        };
        let account_id = self.raika_portal_account_id();
        let url = format!(
            "http://{}/api/project/accounts/{}/connectors/fngg/import",
            self.config.admin_addr(),
            account_id
        );
        let secret = self.raika_admin_secret();
        let client = match reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(25))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                self.fngg_result = format!("Could not create HTTP client: {e}");
                return;
            }
        };
        let mut req = client.post(&url).json(&body);
        if !secret.is_empty() {
            req = req.header("X-ProjectR-Admin-Secret", &secret);
        }
        match req.send() {
            Ok(resp) => {
                let status = resp.status();
                let parsed: serde_json::Value = resp.json().unwrap_or_else(|_| serde_json::json!({}));
                if status.is_success() {
                    self.fngg_export_result.clear();
                    self.fngg_result = format!(
                        "Fortnite.GG import complete ({}): imported {}, duplicates {}, incompatible skipped {}, new RVN {}.",
                        parsed["source_used"].as_str().unwrap_or("unknown"),
                        parsed["imported_count"].as_u64().unwrap_or(0),
                        parsed["duplicate_count"].as_u64().unwrap_or(0),
                        parsed["skipped_incompatible_count"].as_u64().unwrap_or(0),
                        parsed["profile_revision"].as_i64().unwrap_or(0),
                    );
                } else {
                    self.fngg_result = format!(
                        "Fortnite.GG import failed (HTTP {}): {}",
                        status.as_u16(),
                        parsed["error"].as_str().unwrap_or("Unknown error")
                    );
                }
            }
            Err(e) => {
                self.fngg_result = format!(
                    "Backend offline or Fortnite.GG request failed: {e}. Start ProjectR-Backend and try again."
                );
            }
        }
    }

    fn fngg_export_now(&mut self) {
        let account_id = self.raika_portal_account_id();
        let url = format!(
            "http://{}/api/project/accounts/{}/connectors/fngg/export",
            self.config.admin_addr(),
            account_id
        );
        let secret = self.raika_admin_secret();
        let client = match reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(25))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                self.fngg_export_result = format!("Could not create HTTP client: {e}");
                return;
            }
        };
        let mut req = client.get(&url);
        if !secret.is_empty() {
            req = req.header("X-ProjectR-Admin-Secret", &secret);
        }
        match req.send() {
            Ok(resp) => {
                let status = resp.status();
                let parsed: serde_json::Value = resp.json().unwrap_or_else(|_| serde_json::json!({}));
                if status.is_success() {
                    let ids: Vec<String> = parsed["fngg_ids"]
                        .as_array()
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|v| {
                                    v.as_str()
                                        .map(str::to_string)
                                        .or_else(|| v.as_u64().map(|n| n.to_string()))
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    let shareable = parsed["shareable_json"].clone();
                    let _ = std::fs::create_dir_all("ProjectR_Data");
                    let path = "ProjectR_Data/fngg_export.json";
                    let _ = std::fs::write(
                        path,
                        serde_json::to_string_pretty(&shareable).unwrap_or_else(|_| shareable.to_string()),
                    );
                    let link = shareable["url"].as_str().unwrap_or("");
                    self.fngg_export_result = format!(
                        "Fortnite.GG export complete: {} cosmetics.\nIDs: {}\nLocker URL: {}\nSaved JSON: {}",
                        parsed["cosmetic_count"].as_u64().unwrap_or(ids.len() as u64),
                        ids.join(", "),
                        link,
                        path
                    );
                } else {
                    self.fngg_export_result = format!(
                        "Fortnite.GG export failed (HTTP {}): {}",
                        status.as_u16(),
                        parsed["error"].as_str().unwrap_or("Unknown error")
                    );
                }
            }
            Err(e) => {
                self.fngg_export_result = format!(
                    "Backend offline or Fortnite.GG export failed: {e}. Start ProjectR-Backend and try again."
                );
            }
        }
    }

    fn locker_render_now(&mut self, ctx: &egui::Context) {
        let account_id = self.raika_portal_account_id();
        let category = if self.locker_category.trim().is_empty() {
            "all"
        } else {
            self.locker_category.trim()
        };
        let sort_by = if self.locker_sort.trim().is_empty() {
            "rarity_desc"
        } else {
            self.locker_sort.trim()
        };
        let mut url = format!(
            "http://{}/api/project/accounts/{}/locker-image?category={}&sort_by={}&show_names={}&show_season_badges={}&show_variant_counts={}",
            self.config.admin_addr(),
            account_id,
            category,
            sort_by,
            self.locker_show_names,
            self.locker_show_badges,
            self.locker_show_variants,
        );
        if let Ok(cols) = self.locker_columns.trim().parse::<u32>() {
            if (1..=24).contains(&cols) {
                url.push_str(&format!("&columns={cols}"));
            }
        }
        let secret = self.raika_admin_secret();
        let client = match reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(45))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                self.locker_result = format!("Could not create HTTP client: {e}");
                return;
            }
        };
        let mut req = client.get(&url);
        if !secret.is_empty() {
            req = req.header("X-ProjectR-Admin-Secret", &secret);
        }
        match req.send() {
            Ok(resp) => {
                let status = resp.status();
                if !status.is_success() {
                    let text = resp.text().unwrap_or_default();
                    let parsed: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
                    self.locker_result = format!(
                        "Locker render failed (HTTP {}): {}",
                        status.as_u16(),
                        parsed["error"].as_str().unwrap_or("Unknown error")
                    );
                    return;
                }
                match resp.bytes() {
                    Ok(bytes) => {
                        self.locker_png_bytes = bytes.to_vec();
                        match image::load_from_memory(&self.locker_png_bytes) {
                            Ok(decoded) => {
                                let rgba = decoded.to_rgba8();
                                let size = [rgba.width() as usize, rgba.height() as usize];
                                let color_image = egui::ColorImage::from_rgba_unmultiplied(size, rgba.as_raw());
                                self.locker_preview = Some(ctx.load_texture(
                                    "locker_card_preview",
                                    color_image,
                                    egui::TextureOptions::LINEAR,
                                ));
                                self.locker_result = format!(
                                    "Locker PNG generated from native Project R athena profile ({}x{}).",
                                    size[0], size[1]
                                );
                            }
                            Err(e) => {
                                self.locker_result = format!("Backend returned invalid PNG data: {e}");
                            }
                        }
                    }
                    Err(e) => {
                        self.locker_result = format!("Could not read PNG response: {e}");
                    }
                }
            }
            Err(e) => {
                self.locker_result = format!(
                    "Backend offline or locker render failed: {e}. Start ProjectR-Backend and try again."
                );
            }
        }
    }

    fn locker_download_png(&mut self) {
        if self.locker_png_bytes.is_empty() {
            self.locker_result = "Generate a locker PNG first.".to_string();
            return;
        }
        let _ = std::fs::create_dir_all("ProjectR_Data");
        let path = "ProjectR_Data/locker.png";
        match std::fs::write(path, &self.locker_png_bytes) {
            Ok(()) => self.locker_result = format!("Downloaded locker PNG to {path}."),
            Err(e) => self.locker_result = format!("Could not save locker PNG: {e}"),
        }
    }

    fn post_admin(&mut self, path: &str, body: &str) {
        let addr = self.config.admin_addr();
        let headers = if self.admin_secret_input.trim().is_empty() {
            Vec::new()
        } else {
            vec![("X-ProjectR-Admin-Secret", self.admin_secret_input.trim())]
        };
        match http_client::http_request_with_headers(
            &addr,
            "POST",
            path,
            Some(body),
            &headers,
            std::time::Duration::from_secs(2),
        ) {
            Ok(reply) => {
                self.status_log = format!("[Admin {}] HTTP {}: {}", path, reply.status, reply.body);
            }
            Err(e) => {
                self.status_log = format!("[Admin Error] {e}");
            }
        }
    }
}

impl eframe::App for ProjectRLauncherApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.poll_remote_discord_command();
        self.poll_portal_updates();
        self.poll_updater_events();
        let dropped_raika_json = ctx.input(|input| {
            input
                .raw
                .dropped_files
                .iter()
                .filter_map(|f| f.path.clone())
                .find(|p| {
                    p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("json"))
                        .unwrap_or(false)
                })
        });
        if let Some(path) = dropped_raika_json {
            self.raika_json_path = path.display().to_string();
            self.raika_tab = RaikaImportTab::JsonUpload;
            self.raika_load_json_file();
        }
        egui::TopBottomPanel::top("projectr_header").show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.heading("Project R — OT1 (Alpha) to Current Season (v44.10)");
                ui.separator();
                ui.selectable_value(&mut self.active_tab, LauncherTab::PlaySetup, "Play & Setup");
                ui.selectable_value(&mut self.active_tab, LauncherTab::PortalSync, "Portal & Hybrid Sync");
                ui.selectable_value(&mut self.active_tab, LauncherTab::AdminLocker, "Admin Locker");
                ui.selectable_value(&mut self.active_tab, LauncherTab::Connections, "Settings → Connections");
                ui.selectable_value(&mut self.active_tab, LauncherTab::LockerCard, "Locker Card Generator");
                ui.selectable_value(&mut self.active_tab, LauncherTab::ShopAiStudio, "ProjectR-ShopAI");
                ui.selectable_value(&mut self.active_tab, LauncherTab::BackportStudio, "Backport Studio");
                ui.selectable_value(&mut self.active_tab, LauncherTab::SecurityShield, "Security (Shield)");
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    let check_btn = ui.add_enabled(
                        !self.update_check_in_flight,
                        egui::Button::new(if self.update_check_in_flight {
                            "Checking..."
                        } else {
                            "Check for Updates"
                        }),
                    );
                    if check_btn.clicked() {
                        self.start_manual_update_check(ctx);
                    }
                    ui.label(PROJECTR_RELEASE_TAG);
                });
            });
        });

        egui::TopBottomPanel::bottom("projectr_status").show(ctx, |ui| {
            ui.label(format!("Status: {}", self.status_log));
        });

        egui::CentralPanel::default().show(ctx, |ui| {
            match self.update_banner.clone() {
                UpdateBannerState::Hidden => {}
                UpdateBannerState::Available {
                    info,
                    previously_skipped,
                } => {
                    egui::Frame::group(ui.style()).show(ui, |ui| {
                        ui.horizontal(|ui| {
                            let label = if previously_skipped {
                                format!(
                                    "Release {} available (previously skipped; running {})",
                                    info.tag_name, PROJECTR_RELEASE_TAG
                                )
                            } else {
                                format!(
                                    "Update available: {} (running {})",
                                    info.tag_name, PROJECTR_RELEASE_TAG
                                )
                            };
                            ui.strong(label);
                            ui.label(format!(
                                "• {} ({:.1} MB)",
                                info.asset_name,
                                info.asset_size as f64 / (1024.0 * 1024.0)
                            ));
                        });
                        ui.small(&info.release_notes_excerpt);
                        ui.horizontal(|ui| {
                            if ui.button("Download & Verify (SHA-256)").clicked() {
                                self.start_verified_update_download(info.clone(), ctx);
                            }
                            if ui.button("Skip This Version").clicked() {
                                match write_skipped_tag(Path::new("."), &info.tag_name) {
                                    Ok(()) => {
                                        self.status_log = format!(
                                            "Skipped update {}. You can re-check anytime via Check for Updates.",
                                            info.tag_name
                                        );
                                        self.update_banner = UpdateBannerState::Hidden;
                                    }
                                    Err(err) => self.status_log = err,
                                }
                            }
                            ui.hyperlink_to("GitHub Release Page", &info.html_url);
                            if ui.button("Dismiss").clicked() {
                                self.update_banner = UpdateBannerState::Hidden;
                            }
                        });
                    });
                    ui.add_space(6.0);
                }
                UpdateBannerState::Downloading { tag_name } => {
                    egui::Frame::group(ui.style()).show(ui, |ui| {
                        ui.label(format!(
                            "Downloading {tag_name} and verifying SHA256SUMS.txt..."
                        ));
                    });
                    ui.add_space(6.0);
                }
                UpdateBannerState::StagedReady(staged) => {
                    egui::Frame::group(ui.style()).show(ui, |ui| {
                        ui.strong(format!(
                            "Update {} downloaded & SHA-256 verified",
                            staged.tag_name
                        ));
                        ui.small(format!(
                            "SHA-256: {} | Staged file: {}",
                            staged.sha256_hex,
                            staged.downloaded_file.display()
                        ));
                        ui.horizontal(|ui| {
                            if ui.button("Apply Staged Update & Exit").clicked() {
                                self.stop_session();
                                match spawn_staged_apply_helper(&staged.apply_helper_path) {
                                    Ok(()) => {
                                        ctx.send_viewport_cmd(egui::ViewportCommand::Close);
                                    }
                                    Err(err) => {
                                        self.status_log = err;
                                    }
                                }
                            }
                            if ui.button("Dismiss").clicked() {
                                self.update_banner = UpdateBannerState::Hidden;
                            }
                        });
                    });
                    ui.add_space(6.0);
                }
                UpdateBannerState::Error(err) => {
                    egui::Frame::group(ui.style()).show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(format!("Update check/download notice: {err}"));
                            if ui.button("Dismiss").clicked() {
                                self.update_banner = UpdateBannerState::Hidden;
                            }
                        });
                    });
                    ui.add_space(6.0);
                }
            }

            match self.active_tab {
            LauncherTab::PlaySetup => {
                ui.heading("1-Click Setup & Play (OT1 – v44.10)");
                ui.horizontal(|ui| {
                    ui.label("Target Season (OT1 – 44.10):");
                    let presets = supported_season_presets();
                    let active_label = presets
                        .iter()
                        .find(|p| p.version == self.target_version)
                        .map(|p| p.label.as_str())
                        .unwrap_or(self.target_version.as_str());
                    egui::ComboBox::from_id_salt("season_preset_combo")
                        .selected_text(active_label)
                        .show_ui(ui, |ui| {
                            for preset in &presets {
                                if ui
                                    .selectable_label(
                                        self.target_version == preset.version,
                                        &preset.label,
                                    )
                                    .clicked()
                                {
                                    self.target_version = preset.version.clone();
                                    let body = format!(
                                        "{{\"build_version\":\"{}\"}}",
                                        self.target_version
                                    );
                                    self.post_admin("/api/projectr/admin/season", &body);
                                }
                            }
                        });
                    ui.label("Custom:");
                    ui.add(egui::TextEdit::singleline(&mut self.target_version).desired_width(64.0));
                    if ui.button("Apply").clicked() {
                        if is_supported_build_version(&self.target_version) {
                            let body = format!("{{\"build_version\":\"{}\"}}", self.target_version);
                            self.post_admin("/api/projectr/admin/season", &body);
                        } else {
                            self.status_log = format!(
                                "Version '{}' is outside supported range OT1 – 44.10.",
                                self.target_version
                            );
                        }
                    }
                });

                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.label("Build Folder:");
                    ui.text_edit_singleline(&mut self.build_folder);
                    if ui.button("Auto-Detect Version").clicked() {
                        if let Some(ver) = detect_version_from_folder(Path::new(&self.build_folder)) {
                            self.target_version = ver.clone();
                            self.status_log = format!("Detected v{ver} from folder path.");
                        } else {
                            self.status_log = "Could not detect version from folder name; choose from preset dropdown or type Custom.".to_string();
                        }
                    }
                    if ui.button("Prepare & Clone Client").clicked() {
                        match prepare_build_folder_for_device(
                            Path::new(&self.build_folder),
                            &self.target_version,
                            self.target_device,
                        ) {
                            Ok(msg) => self.status_log = msg,
                            Err(err) => self.status_log = err,
                        }
                    }
                    if ui.button("Scan Creative Assets").clicked() {
                        let source = self.build_folder.clone();
                        self.trigger_creative_asset_scan(&source);
                    }
                });

                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.label("Target Device:");
                    egui::ComboBox::from_id_salt("target_device_combo")
                        .selected_text(self.target_device.label())
                        .show_ui(ui, |ui| {
                            for dev in TargetDevicePlatform::all() {
                                if ui
                                    .selectable_value(&mut self.target_device, *dev, dev.label())
                                    .clicked()
                                {
                                    let body = serde_json::json!({
                                        "target_device": self.target_device,
                                        "lan_host_ip": self.lan_host_ip
                                    })
                                    .to_string();
                                    self.post_admin("/api/projectr/launcher/remote", &body);
                                }
                            }
                        });
                    ui.label("LAN Host IP:");
                    ui.add(egui::TextEdit::singleline(&mut self.lan_host_ip).desired_width(110.0));
                    if ui.button("Export Device Config").clicked() {
                        match export_device_bridge_bundle(
                            self.target_device,
                            &self.lan_host_ip,
                            &self.target_version,
                            &self.config,
                        ) {
                            Ok(msg) => self.status_log = msg,
                            Err(err) => self.status_log = err,
                        }
                    }
                });

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.label("Mode / Playlist:");
                    egui::ComboBox::from_id_salt("playlist_combo")
                        .selected_text(self.selected_playlist.label())
                        .show_ui(ui, |ui| {
                            for opt in PlaylistOption::all() {
                                ui.selectable_value(&mut self.selected_playlist, *opt, opt.label());
                            }
                        });
                    ui.checkbox(&mut self.inject_gameserver, "Inject Local GameServer DLL (ProjectR_GS.dll)");
                });

                ui.add_space(8.0);
                ui.add(egui::Slider::new(&mut self.bot_count, 0..=99).text("AI Bot Fill (0-99)"));

                ui.add_space(12.0);
                ui.horizontal(|ui| {
                    let play_label = if self.session_mode == "online_multiplayer" {
                        "Play Online LAN Session (Backend + Discord Bot + Client)"
                    } else {
                        "Play Offline Session (Backend + Discord Bot + Client)"
                    };
                    if ui.button(play_label).clicked() {
                        self.start_session_with_current();
                    }
                    if ui.button("Check Discord Bot").clicked() {
                        let bot_addr = format!("127.0.0.1:{}", self.config.discord.ipc_port);
                        match http_request(&bot_addr, "GET", "/", None) {
                            Ok(r) => self.status_log = format!("[Discord Bot] {}", r.body),
                            Err(e) => self.status_log = format!("[Discord Bot offline] {e}"),
                        }
                    }
                    if ui.button("Stop Session").clicked() {
                        self.stop_session();
                    }
                });
            }

            LauncherTab::AdminLocker => {
                ui.heading("Admin Locker & Progression");
                ui.horizontal(|ui| {
                    if ui.button("Unlock All Mode").clicked() {
                        self.progression_mode = ProgressionMode::UnlockAll;
                        self.post_admin(
                            "/api/projectr/admin/mode",
                            "{\"progression_mode\":\"unlock_all\"}",
                        );
                    }
                    if ui.button("Progression Mode").clicked() {
                        self.progression_mode = ProgressionMode::Progression;
                        self.post_admin(
                            "/api/projectr/admin/mode",
                            "{\"progression_mode\":\"progression\"}",
                        );
                    }
                });

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.add(
                        egui::Slider::new(&mut self.peely_percent, 0..=100)
                            .text("Golden Peely % (maps to Level 350)"),
                    );
                    if ui.button("Apply Peely").clicked() {
                        let lvl = (self.peely_percent * 350) / 100;
                        let body = format!(
                            "{{\"template_id\":\"AthenaCharacter:CID_694_Athena_Commando_M_BananaAgent_Gold\",\"level\":{lvl}}}"
                        );
                        self.post_admin("/api/projectr/admin/locker/progressive_level", &body);
                    }
                });

                ui.horizontal(|ui| {
                    ui.add(
                        egui::Slider::new(&mut self.scratched_8ball_percent, 0..=100)
                            .text("Scratched 8-Ball %"),
                    );
                    if ui.button("Apply 8-Ball").clicked() {
                        let body = format!(
                            "{{\"template_id\":\"AthenaCharacter:CID_563_Athena_Commando_M_8Ball\",\"level\":{}}}",
                            self.scratched_8ball_percent
                        );
                        self.post_admin("/api/projectr/admin/locker/progressive_level", &body);
                    }
                });

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.label("V-Bucks:");
                    ui.text_edit_singleline(&mut self.vbucks_input);
                    if ui.button("Set V-Bucks").clicked() {
                        let amt: i64 = self.vbucks_input.trim().parse().unwrap_or(13500);
                        self.post_admin(
                            "/api/projectr/admin/locker/set_vbucks",
                            &format!("{{\"amount\":{amt}}}"),
                        );
                    }
                    if ui.button("Reset Refund Tickets").clicked() {
                        self.post_admin(
                            "/api/projectr/admin/locker/reset_refund_tickets",
                            "{\"tickets\":3}",
                        );
                    }
                });

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.label("Template ID:");
                    ui.text_edit_singleline(&mut self.grant_template_input);
                    if ui.button("Grant").clicked() {
                        let body = format!("{{\"template_id\":\"{}\"}}", self.grant_template_input);
                        self.post_admin("/api/projectr/admin/locker/grant", &body);
                    }
                });

                ui.add_space(12.0);
                ui.separator();
                egui::Frame::group(ui.style()).show(ui, |ui| {
                    ui.heading("Raika Checker Sync");
                    ui.label("Account / Locker settings: sync the official Raika Checker API or upload a Raika JSON / raw athena.json export. Only ProjectR-Backend calls api.raika.gg.");
                    let raika_key_present = self
                        .config
                        .raika_api_key
                        .as_deref()
                        .map(|k| !k.trim().is_empty())
                        .unwrap_or(false)
                        || env::var("RAIKA_API_KEY")
                            .map(|k| !k.trim().is_empty())
                            .unwrap_or(false);
                    ui.horizontal(|ui| {
                        ui.selectable_value(
                            &mut self.raika_tab,
                            RaikaImportTab::ApiSync,
                            "Raika API Sync",
                        );
                        ui.selectable_value(
                            &mut self.raika_tab,
                            RaikaImportTab::JsonUpload,
                            "Upload Raika JSON",
                        );
                        ui.separator();
                        ui.label(format!(
                            "Server API key (ProjectR.toml/.env/.env.local): {}",
                            if raika_key_present { "configured" } else { "not configured" }
                        ));
                    });
                    match self.raika_tab {
                        RaikaImportTab::ApiSync => {
                            if !raika_key_present {
                                ui.small("RAIKA_API_KEY is not configured on this launcher/server. Get a key from @Raika_CheckBot on Telegram (Settings -> API Key), set RAIKA_API_KEY in .env.local, .env or ProjectR.toml, then restart ProjectR-Backend. Docs: https://api.raika.gg/docs");
                            }
                            ui.horizontal(|ui| {
                                ui.label("Check ID (blank starts a new Raika check):");
                                ui.add(
                                    egui::TextEdit::singleline(&mut self.raika_query)
                                        .desired_width(320.0)
                                        .hint_text("Leave blank or paste chk_..."),
                                );
                            });
                            ui.small("Raika uses one-time Epic OAuth checks: start the check, open the authorization URL, approve it, then click again with the check ID.");
                            ui.horizontal(|ui| {
                                if ui.button("Start / Import Raika Check").clicked() {
                                    self.raika_import_now();
                                }
                            });
                        }
                        RaikaImportTab::JsonUpload => {
                            ui.horizontal(|ui| {
                                ui.label("JSON file path:");
                                ui.add(
                                    egui::TextEdit::singleline(&mut self.raika_json_path)
                                        .desired_width(360.0),
                                );
                                if ui.button("Load .json File").clicked() {
                                    self.raika_load_json_file();
                                }
                            });
                            ui.add(
                                egui::TextEdit::multiline(&mut self.raika_json_text)
                                    .desired_rows(4)
                                    .desired_width(f32::INFINITY)
                                    .hint_text("Drop a .json file, load a path, or paste Raika JSON / athena.json here"),
                            );
                            if ui.button("Import Raika JSON").clicked() {
                                self.raika_import_now();
                            }
                        }
                    }
                    ui.horizontal(|ui| {
                        ui.checkbox(
                            &mut self.raika_overwrite,
                            "Replace existing cosmetics (keeps loadouts & currency)",
                        );
                        ui.label("Target build:");
                        egui::ComboBox::from_id_salt("raika_build_combo")
                            .selected_text(&self.raika_build)
                            .show_ui(ui, |ui| {
                                for preset in RAIKA_BUILD_OPTIONS {
                                    ui.selectable_value(
                                        &mut self.raika_build,
                                        (*preset).to_string(),
                                        *preset,
                                    );
                                }
                            });
                        ui.small("Builds below 28.00 skip Kicks (AthenaShoe).");
                    });
                    if !self.raika_result.trim().is_empty() {
                        ui.separator();
                        ui.monospace(&self.raika_result);
                    }
                });
            }

            LauncherTab::Connections => {
                ui.heading("Settings → Connections");
                ui.label("Decoupled external locker sync cards. Only ProjectR-Backend talks to Raika or Fortnite.GG and writes the native profile.");
                ui.add_space(8.0);
                egui::Frame::group(ui.style()).show(ui, |ui| {
                    ui.heading("Raika Checker Sync");
                    ui.label("Official Raika Checker API OAuth checks (https://api.raika.gg/docs) or Raika JSON / raw athena.json import.");
                    let raika_key_present = self
                        .config
                        .raika_api_key
                        .as_deref()
                        .map(|k| !k.trim().is_empty())
                        .unwrap_or(false)
                        || env::var("RAIKA_API_KEY").map(|k| !k.trim().is_empty()).unwrap_or(false);
                    ui.horizontal(|ui| {
                        ui.selectable_value(&mut self.raika_tab, RaikaImportTab::ApiSync, "Raika API Sync");
                        ui.selectable_value(&mut self.raika_tab, RaikaImportTab::JsonUpload, "Upload Raika JSON");
                        ui.separator();
                        ui.label(format!("Server API key: {}", if raika_key_present { "configured" } else { "not configured" }));
                    });
                    match self.raika_tab {
                        RaikaImportTab::ApiSync => {
                            if !raika_key_present {
                                ui.small("RAIKA_API_KEY not configured. Get a key from @Raika_CheckBot on Telegram (Settings -> API Key), set RAIKA_API_KEY in .env.local, .env or ProjectR.toml, then restart ProjectR-Backend. Docs: https://api.raika.gg/docs");
                            }
                            ui.horizontal(|ui| {
                                ui.label("Check ID (blank starts a new Raika check):");
                                ui.add(egui::TextEdit::singleline(&mut self.raika_query).desired_width(300.0).hint_text("Leave blank or paste chk_..."));
                            });
                            ui.small("Start the check, open the Epic authorization URL, approve it, then click Start / Import Raika Check again with the check ID.");
                            ui.horizontal(|ui| {
                                if ui.button("Start / Import Raika Check").clicked() {
                                    self.raika_import_now();
                                }
                            });
                        }
                        RaikaImportTab::JsonUpload => {
                            ui.horizontal(|ui| {
                                ui.label("JSON file path:");
                                ui.add(egui::TextEdit::singleline(&mut self.raika_json_path).desired_width(320.0));
                                if ui.button("Load .json File").clicked() {
                                    self.raika_load_json_file();
                                }
                            });
                            ui.add(egui::TextEdit::multiline(&mut self.raika_json_text).desired_rows(3).desired_width(f32::INFINITY).hint_text("Drop a .json file, load a path, or paste Raika JSON"));
                            if ui.button("Import Raika JSON").clicked() {
                                self.raika_import_now();
                            }
                        }
                    }
                    ui.horizontal(|ui| {
                        ui.checkbox(&mut self.raika_overwrite, "Replace existing cosmetics (keeps loadouts & currency)");
                        ui.label("Target build:");
                        egui::ComboBox::from_id_salt("connections_raika_build").selected_text(&self.raika_build).show_ui(ui, |ui| {
                            for preset in RAIKA_BUILD_OPTIONS {
                                ui.selectable_value(&mut self.raika_build, (*preset).to_string(), *preset);
                            }
                        });
                    });
                    if !self.raika_result.trim().is_empty() {
                        ui.separator();
                        ui.monospace(&self.raika_result);
                    }
                });
                ui.add_space(10.0);
                egui::Frame::group(ui.style()).show(ui, |ui| {
                    ui.heading("Fortnite.GG Locker Sync");
                    ui.label("Import a Fortnite.GG locker URL / JSON dump into your native locker, or export your Project R athena profile as Fortnite.GG IDs + shareable JSON.");
                    ui.horizontal(|ui| {
                        ui.label("Locker URL:");
                        ui.add(egui::TextEdit::singleline(&mut self.fngg_url).desired_width(520.0).hint_text("https://fortnite.gg/my-locker?items=..."));
                    });
                    ui.horizontal(|ui| {
                        ui.label("JSON file path:");
                        ui.add(egui::TextEdit::singleline(&mut self.fngg_json_path).desired_width(420.0));
                        if ui.button("Import JSON File").clicked() {
                            self.fngg_url.clear();
                            self.fngg_import_now();
                        }
                    });
                    ui.horizontal(|ui| {
                        ui.checkbox(&mut self.fngg_overwrite, "Replace existing cosmetics (keeps loadouts & currency)");
                        ui.label("Target build:");
                        egui::ComboBox::from_id_salt("connections_fngg_build").selected_text(&self.fngg_build).show_ui(ui, |ui| {
                            for preset in RAIKA_BUILD_OPTIONS {
                                ui.selectable_value(&mut self.fngg_build, (*preset).to_string(), *preset);
                            }
                        });
                    });
                    ui.horizontal(|ui| {
                        if ui.button("Import from Fortnite.GG").clicked() {
                            self.fngg_import_now();
                        }
                        if ui.button("Export to Fortnite.GG").clicked() {
                            self.fngg_export_now();
                        }
                    });
                    if !self.fngg_result.trim().is_empty() {
                        ui.separator();
                        ui.monospace(&self.fngg_result);
                    }
                    if !self.fngg_export_result.trim().is_empty() {
                        ui.separator();
                        ui.monospace(&self.fngg_export_result);
                    }
                });
            }

            LauncherTab::LockerCard => {
                ui.heading("Locker Card Generator");
                ui.label("Standalone AK47-style PNG generated only from your native Project R athena + common_core profiles. No Raika or Fortnite.GG data is used.");
                ui.horizontal(|ui| {
                    ui.label("Category:");
                    egui::ComboBox::from_id_salt("locker_category_combo")
                        .selected_text(&self.locker_category)
                        .show_ui(ui, |ui| {
                            for category in ["all", "skins", "back_blings", "pickaxes", "gliders", "emotes", "wraps", "contrails", "kicks", "exclusives"] {
                                ui.selectable_value(&mut self.locker_category, category.to_string(), category);
                            }
                        });
                    ui.label("Sort:");
                    egui::ComboBox::from_id_salt("locker_sort_combo")
                        .selected_text(&self.locker_sort)
                        .show_ui(ui, |ui| {
                            for sort in ["rarity_desc", "season_asc", "alphabetical"] {
                                ui.selectable_value(&mut self.locker_sort, sort.to_string(), sort);
                            }
                        });
                    ui.label("Columns (auto if blank):");
                    ui.add(egui::TextEdit::singleline(&mut self.locker_columns).desired_width(48.0));
                });
                ui.horizontal(|ui| {
                    ui.checkbox(&mut self.locker_show_names, "Show names");
                    ui.checkbox(&mut self.locker_show_badges, "Season badges");
                    ui.checkbox(&mut self.locker_show_variants, "Variant counts");
                    if ui.button("Generate PNG Preview").clicked() {
                        self.locker_render_now(ui.ctx());
                    }
                    if ui.button("Download PNG").clicked() {
                        self.locker_download_png();
                    }
                });
                if !self.locker_result.trim().is_empty() {
                    ui.monospace(&self.locker_result);
                }
                ui.separator();
                if let Some(texture) = &self.locker_preview {
                    let size = texture.size_vec2();
                    let scale = (900.0 / size.x.max(1.0)).min(1.0);
                    ui.image((texture.id(), size * scale));
                } else {
                    ui.label("No preview yet. Click 'Generate PNG Preview' to fetch /locker-image from ProjectR-Backend.");
                }
            }

            LauncherTab::ShopAiStudio => {
                ui.heading("ProjectR-ShopAI Studio");
                ui.horizontal(|ui| {
                    if ui.button("Load Current Shop").clicked() {
                        let addr = self.config.http_addr();
                        match http_request(&addr, "GET", "/fortnite/api/storefront/v2/catalog", None) {
                            Ok(r) => self.shop_catalog_preview = r.body,
                            Err(e) => self.shop_catalog_preview = e,
                        }
                    }
                    if ui.button("Force 24h AI Rotation").clicked() {
                        let addr = self.config.http_addr();
                        match http_request(&addr, "POST", "/api/projectr/shop/rotate", Some("{}")) {
                            Ok(r) => self.shop_catalog_preview = r.body,
                            Err(e) => self.shop_catalog_preview = e,
                        }
                    }
                });
                egui::ScrollArea::vertical().max_height(260.0).show(ui, |ui| {
                    ui.monospace(&self.shop_catalog_preview);
                });
            }

            LauncherTab::BackportStudio => {
                ui.heading("Backport Studio (.NET 10)");
                ui.horizontal(|ui| {
                    ui.label("Retail Paks Path:");
                    ui.text_edit_singleline(&mut self.pak_source_input);
                });
                ui.horizontal(|ui| {
                    if ui.button("Run project-r-backporter").clicked() {
                        self.run_backporter_default();
                    }
                    if ui.button("Scan Creative Assets (.pak/.utoc)").clicked() {
                        let paks = self.pak_source_input.clone();
                        self.trigger_creative_asset_scan(&paks);
                    }
                });
            }

            LauncherTab::SecurityShield => {
                ui.heading("ProjectR-Shield Security");
                ui.label("Loopback Isolation: 127.0.0.1 (3551 HTTP, 3552 XMPP, 3553 Admin, 7777 GS UDP @ 60Hz)");
                ui.horizontal(|ui| {
                    ui.label("Admin Secret Whitelist:");
                    ui.add(egui::TextEdit::singleline(&mut self.admin_secret_input).password(true));
                    if ui.button("Apply Secret").clicked() {
                        if self.admin_secret_input.trim().is_empty() {
                            self.status_log = "Enter your PROJECTR_ADMIN_SECRET configured on the backend.".to_string();
                        } else {
                            self.post_admin(
                                "/api/projectr/shield/telemetry",
                                "{\"event_id\":\"\",\"timestamp\":\"2026-01-01T00:00:00Z\",\"process_name\":\"ProjectR-Launcher.exe\",\"loopback_verified\":true,\"hook_integrity_ok\":true,\"gameserver_tick_rate\":60,\"status\":\"nominal\",\"message\":\"Admin secret submitted via launcher\"}",
                            );
                        }
                    }
                });
                if ui.button("Query Shield Integrity").clicked() {
                    let addr = self.config.admin_addr();
                    match http_request(&addr, "GET", "/api/projectr/shield/status", None) {
                        Ok(r) => self.shield_status_preview = r.body,
                        Err(e) => self.shield_status_preview = e,
                    }
                }
                egui::ScrollArea::vertical().max_height(240.0).show(ui, |ui| {
                    ui.monospace(&self.shield_status_preview);
                });
            }

            LauncherTab::PortalSync => {
                ui.heading("Web Portal & Hybrid Dev Sync");
                ui.label("Synchronizes your website Hybrid Dev & Locker settings (and ProjectR_Data/portal_vault.json) with this desktop launcher and local offline backend.");

                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.label("Portal URL:");
                    let resp = ui.add(
                        egui::TextEdit::singleline(&mut self.portal_url).desired_width(280.0),
                    );
                    if resp.changed() {
                        let normalized = normalize_portal_url(&self.portal_url);
                        if let Ok(mut guard) = self.portal_poll_url.lock() {
                            *guard = normalized;
                        }
                    }
                    if ui.button("Pull from Website").clicked() {
                        self.pull_portal_now();
                    }
                    if ui.button("Push to Website").clicked() {
                        self.push_portal_now();
                    }
                    if ui.button("Sync to Local Backend").clicked() {
                        self.sync_portal_to_backend_now();
                    }
                });

                ui.horizontal(|ui| {
                    ui.checkbox(&mut self.auto_sync_from_portal, "Auto-sync settings from Website (every 3s)");
                    ui.checkbox(&mut self.auto_handle_portal_actions, "Auto-handle Website Launch / Stop actions");
                });

                ui.add_space(6.0);
                egui::Frame::group(ui.style()).show(ui, |ui| {
                    ui.strong(format!("Sync Status: {}", self.portal_sync_status));
                    ui.small(format!(
                        "Equipped: {} | {} | {} | {} | {}",
                        self.portal_snapshot.equipped_character,
                        self.portal_snapshot.equipped_backpack,
                        self.portal_snapshot.equipped_pickaxe,
                        self.portal_snapshot.equipped_glider,
                        self.portal_snapshot.equipped_emote
                    ));
                });

                ui.add_space(8.0);
                egui::Frame::group(ui.style()).show(ui, |ui| {
                    ui.strong("Creator & HUD Preferences (Synced with Website)");
                    ui.horizontal(|ui| {
                        ui.label("Custom Display Name:");
                        ui.add(
                            egui::TextEdit::singleline(&mut self.portal_snapshot.display_name)
                                .desired_width(180.0),
                        );
                        ui.checkbox(&mut self.portal_snapshot.disable_marks, "Disable Marks (Clean HUD)");
                        ui.checkbox(&mut self.portal_snapshot.classic_emote_wheel, "Classic Emote Menu");
                    });
                    ui.horizontal(|ui| {
                        ui.add(
                            egui::Slider::new(&mut self.portal_snapshot.victory_crowns, 0..=9999)
                                .text("Victory Crowns"),
                        );
                        ui.label("Ranked Tier:");
                        let selected_rank = self.portal_snapshot.ranked_rank.clone();
                        let ranks = [
                            "Unreal #1",
                            "Unreal",
                            "Champion",
                            "Elite",
                            "Diamond III",
                            "Platinum I",
                            "Gold I",
                            "Unranked",
                        ];
                        egui::ComboBox::from_id_salt("portal_rank_combo")
                            .selected_text(&selected_rank)
                            .show_ui(ui, |ui| {
                                for r in ranks {
                                    ui.selectable_value(
                                        &mut self.portal_snapshot.ranked_rank,
                                        r.to_string(),
                                        r,
                                    );
                                }
                            });
                    });
                    ui.horizontal(|ui| {
                        if ui.button("Save Creator Settings to Website").clicked() {
                            self.push_portal_now();
                        }
                        if ui.button("Save & Apply to Local Backend").clicked() {
                            self.push_portal_now();
                            self.sync_portal_to_backend_now();
                        }
                    });
                });

                ui.add_space(8.0);
                egui::Frame::group(ui.style()).show(ui, |ui| {
                    ui.strong("1-Click Curated Presets (Website -> Launcher -> Offline Backend)");
                    ui.horizontal(|ui| {
                        if ui.button("Preset 1: Black/Gold Unreal").clicked() {
                            self.apply_portal_preset_now("preset_1");
                        }
                        if ui.button("Preset 2: OG Galaxy").clicked() {
                            self.apply_portal_preset_now("preset_2");
                        }
                        if ui.button("Preset 3: Renegade + Black Shield").clicked() {
                            self.apply_portal_preset_now("preset_3");
                        }
                        if ui.button("Preset 4: STW Founder").clicked() {
                            self.apply_portal_preset_now("preset_4");
                        }
                    });
                });

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    if ui.button("Sync & Launch Offline/LAN Session").clicked() {
                        self.push_portal_now();
                        self.sync_portal_to_backend_now();
                        self.start_session_with_current();
                        let _ = post_portal_hybrid_action(&self.portal_url, "launch");
                    }
                    if ui.button("Stop Session & Update Portal").clicked() {
                        self.stop_session();
                        let _ = post_portal_hybrid_action(&self.portal_url, "stop");
                    }
                });
            }
            }
        });
    }
}

impl Drop for ProjectRLauncherApp {
    fn drop(&mut self) {
        self.stop_session();
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.iter().any(|a| a == "--version") {
        println!("ProjectR-Launcher {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("Usage: ProjectR-Launcher [--e2e-test] [--mock-verify] [--version] [--help]");
        return;
    }
    let is_e2e = args.iter().any(|a| a == "--e2e-test");
    let is_mock_verify = args.iter().any(|a| a == "--mock-verify");

    if is_e2e || is_mock_verify {
        if let Err(err) = verify::run_standalone_verification(is_mock_verify) {
            eprintln!("[FAIL] {err}");
            std::process::exit(1);
        }
        return;
    }

    let native_options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([960.0, 640.0])
            .with_title("Project R Launcher — OT1 to Current Season (v44.10)"),
        ..Default::default()
    };

    if let Err(err) = eframe::run_native(
        "Project R Launcher",
        native_options,
        Box::new(|cc| Ok(Box::new(ProjectRLauncherApp::new(cc.egui_ctx.clone())))),
    ) {
        eprintln!("Failed starting Project R Launcher UI: {err}");
        std::process::exit(1);
    }
}
