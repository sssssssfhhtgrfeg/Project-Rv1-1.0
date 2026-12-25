use project_r_shared::constant_time_eq;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub const PROJECTR_RELEASE_TAG: &str = "V.01.20";
pub const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/latest";

const MAX_CHECKSUM_FILE_BYTES: usize = 1024 * 1024;
const MAX_UPDATE_ARCHIVE_BYTES: usize = 512 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GitHubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubReleasePayload {
    pub tag_name: String,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub assets: Vec<GitHubReleaseAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvailableUpdate {
    pub tag_name: String,
    pub html_url: String,
    pub release_notes_excerpt: String,
    pub asset_name: String,
    pub asset_url: String,
    pub asset_size: u64,
    pub checksum_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdateCheckOutcome {
    UpToDate {
        current_tag: String,
        latest_tag: String,
    },
    Skipped(AvailableUpdate),
    UpdateAvailable(AvailableUpdate),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StagedUpdateInfo {
    pub tag_name: String,
    pub staging_dir: PathBuf,
    pub downloaded_file: PathBuf,
    pub sha256_hex: String,
    pub apply_helper_path: PathBuf,
    pub instructions: String,
}

#[derive(Debug)]
pub enum UpdaterEvent {
    Checked(Result<UpdateCheckOutcome, String>),
    Downloaded(Result<StagedUpdateInfo, String>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedVersion {
    nums: Vec<u32>,
    is_prerelease: bool,
}

fn parse_version_internal(raw: &str) -> Option<ParsedVersion> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let without_prefix = trimmed
        .strip_prefix("Release-")
        .or_else(|| trimmed.strip_prefix("release-"))
        .unwrap_or(trimmed)
        .trim_start_matches(['v', 'V'])
        .trim_start_matches('.');

    if without_prefix.is_empty() {
        return None;
    }

    let without_build = without_prefix
        .split_once('+')
        .map(|(head, _)| head)
        .unwrap_or(without_prefix);

    let (core_part, is_prerelease) = match without_build.split_once('-') {
        Some((core, pre)) => (core, !pre.trim().is_empty()),
        None => (without_build, false),
    };

    let mut nums = Vec::new();
    for segment in core_part.split('.') {
        if segment.is_empty() || !segment.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let val = segment.parse::<u32>().ok()?;
        nums.push(val);
    }

    if nums.is_empty() {
        return None;
    }

    while nums.len() > 1 && nums.last() == Some(&0) {
        nums.pop();
    }

    Some(ParsedVersion {
        nums,
        is_prerelease,
    })
}

pub fn parse_release_version(raw: &str) -> Option<Vec<u32>> {
    parse_version_internal(raw).map(|parsed| parsed.nums)
}

pub fn is_newer_version(current_tag: &str, candidate_tag: &str) -> bool {
    let Some(current) = parse_version_internal(current_tag) else {
        return false;
    };
    let Some(candidate) = parse_version_internal(candidate_tag) else {
        return false;
    };

    match candidate.nums.cmp(&current.nums) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => current.is_prerelease && !candidate.is_prerelease,
    }
}

pub fn sanitize_tag_for_path(tag: &str) -> Option<String> {
    let clean: String = tag
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = clean.trim_matches('.').trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.contains("..") {
        return None;
    }
    Some(trimmed.to_string())
}

pub fn is_trusted_release_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let host_and_port = rest.split('/').next().unwrap_or("");
    if host_and_port.is_empty() || host_and_port.contains('@') || host_and_port.contains('\\') {
        return false;
    }
    let host = host_and_port.split(':').next().unwrap_or("");
    matches!(
        host.to_ascii_lowercase().as_str(),
        "api.github.com"
            | "github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
            | "github-releases.githubusercontent.com"
    )
}

pub fn current_target_os() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

pub fn select_asset_for_platform<'a>(
    assets: &'a [GitHubReleaseAsset],
    target_os: &str,
) -> Option<&'a GitHubReleaseAsset> {
    let find_exact = |name: &str| assets.iter().find(|a| a.name.eq_ignore_ascii_case(name));
    match target_os.to_ascii_lowercase().as_str() {
        "windows" => find_exact("ProjectR-Windows-x64.zip")
            .or_else(|| find_exact("ProjectR-Setup-Windows-x64.exe"))
            .or_else(|| {
                assets.iter().find(|a| {
                    let lower = a.name.to_ascii_lowercase();
                    lower.starts_with("projectr-")
                        && lower.contains("windows")
                        && (lower.ends_with(".zip") || lower.ends_with(".exe"))
                })
            }),
        "macos" => find_exact("ProjectR-macOS-Universal.tar.gz").or_else(|| {
            assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.starts_with("projectr-")
                    && lower.contains("macos")
                    && lower.ends_with(".tar.gz")
            })
        }),
        "linux" => find_exact("ProjectR-Linux-x64.tar.gz").or_else(|| {
            assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.starts_with("projectr-")
                    && lower.contains("linux")
                    && lower.ends_with(".tar.gz")
            })
        }),
        _ => None,
    }
}

pub fn find_checksum_asset<'a>(
    assets: &'a [GitHubReleaseAsset],
) -> Option<&'a GitHubReleaseAsset> {
    assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
}

pub fn parse_sha256sums(contents: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let stripped = contents.strip_prefix('\u{feff}').unwrap_or(contents);

    for raw_line in stripped.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.splitn(2, char::is_whitespace);
        let Some(hash_raw) = parts.next().map(str::trim) else {
            continue;
        };
        let Some(file_raw) = parts.next().map(str::trim) else {
            continue;
        };
        if hash_raw.len() != 64 || !hash_raw.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let file_clean = file_raw.trim_start_matches('*').trim();
        let Some(base_name) = file_clean
            .rsplit(['/', '\\'])
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        map.insert(base_name.to_string(), hash_raw.to_ascii_lowercase());
    }

    map
}

pub fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn verify_sha256_hex(bytes: &[u8], expected_hex: &str) -> Result<String, String> {
    let normalized = expected_hex.trim().to_ascii_lowercase();
    if normalized.len() != 64 || !normalized.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid SHA-256 entry in SHA256SUMS.txt".to_string());
    }
    let actual = compute_sha256_hex(bytes);
    if !constant_time_eq(actual.as_bytes(), normalized.as_bytes()) {
        return Err(format!(
            "SHA-256 mismatch: expected {normalized}, got {actual}"
        ));
    }
    Ok(actual)
}

pub fn skipped_tag_path(base_dir: &Path) -> PathBuf {
    base_dir.join("ProjectR_Data").join("skipped_update.txt")
}

pub fn read_skipped_tag(base_dir: &Path) -> Option<String> {
    fs::read_to_string(skipped_tag_path(base_dir))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn write_skipped_tag(base_dir: &Path, tag: &str) -> Result<(), String> {
    let data_dir = base_dir.join("ProjectR_Data");
    fs::create_dir_all(&data_dir)
        .map_err(|e| format!("Failed creating {}: {e}", data_dir.display()))?;
    fs::write(skipped_tag_path(base_dir), format!("{}\n", tag.trim()))
        .map_err(|e| format!("Failed saving skipped update tag: {e}"))
}

pub fn clear_skipped_tag(base_dir: &Path) {
    let path = skipped_tag_path(base_dir);
    if path.exists() {
        let _ = fs::remove_file(path);
    }
}

pub fn format_release_notes_excerpt(body: Option<&str>) -> String {
    let Some(raw) = body.map(str::trim).filter(|s| !s.is_empty()) else {
        return "See GitHub release page for full changelog.".to_string();
    };
    let single_block: Vec<&str> = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .take(4)
        .collect();
    let joined = single_block.join(" | ");
    if joined.chars().count() > 220 {
        let truncated: String = joined.chars().take(217).collect();
        format!("{truncated}...")
    } else {
        joined
    }
}

pub fn evaluate_release_payload(
    current_tag: &str,
    payload: &GitHubReleasePayload,
    target_os: &str,
    base_dir: &Path,
) -> Result<UpdateCheckOutcome, String> {
    if payload.draft {
        return Err("Latest GitHub release is still a draft.".to_string());
    }
    if parse_release_version(&payload.tag_name).is_none() {
        return Err(format!(
            "Unrecognized release tag format '{}'.",
            payload.tag_name
        ));
    }
    if !is_newer_version(current_tag, &payload.tag_name) {
        return Ok(UpdateCheckOutcome::UpToDate {
            current_tag: current_tag.to_string(),
            latest_tag: payload.tag_name.clone(),
        });
    }

    let asset = select_asset_for_platform(&payload.assets, target_os).ok_or_else(|| {
        format!(
            "Release {} has no downloadable asset matching OS '{target_os}'.",
            payload.tag_name
        )
    })?;
    let checksum_asset = find_checksum_asset(&payload.assets).ok_or_else(|| {
        format!(
            "Release {} is missing required SHA256SUMS.txt checksum manifest.",
            payload.tag_name
        )
    })?;

    if !is_trusted_release_url(&asset.browser_download_url)
        || !is_trusted_release_url(&checksum_asset.browser_download_url)
    {
        return Err("Release asset URL failed GitHub HTTPS origin check.".to_string());
    }

    let html_url = if is_trusted_release_url(&payload.html_url) {
        payload.html_url.clone()
    } else {
        format!(
            "https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/tag/{}",
            payload.tag_name.trim()
        )
    };

    let available = AvailableUpdate {
        tag_name: payload.tag_name.clone(),
        html_url,
        release_notes_excerpt: format_release_notes_excerpt(payload.body.as_deref()),
        asset_name: asset.name.clone(),
        asset_url: asset.browser_download_url.clone(),
        asset_size: asset.size,
        checksum_url: checksum_asset.browser_download_url.clone(),
    };

    if read_skipped_tag(base_dir).as_deref() == Some(payload.tag_name.trim()) {
        Ok(UpdateCheckOutcome::Skipped(available))
    } else {
        Ok(UpdateCheckOutcome::UpdateAvailable(available))
    }
}

pub fn stage_verified_update_from_bytes(
    update: &AvailableUpdate,
    checksums_txt: &str,
    archive_bytes: &[u8],
    base_dir: &Path,
    install_dir: &Path,
) -> Result<StagedUpdateInfo, String> {
    if update.asset_name.contains('/')
        || update.asset_name.contains('\\')
        || update.asset_name.contains("..")
        || update.asset_name.trim().is_empty()
    {
        return Err(format!("Unsafe asset filename '{}'.", update.asset_name));
    }

    let sums = parse_sha256sums(checksums_txt);
    let expected_hash = sums.get(&update.asset_name).ok_or_else(|| {
        format!(
            "SHA256SUMS.txt does not contain an entry for '{}'; aborting unverified update.",
            update.asset_name
        )
    })?;

    let verified_hex = verify_sha256_hex(archive_bytes, expected_hash)?;

    let safe_tag = sanitize_tag_for_path(&update.tag_name)
        .ok_or_else(|| format!("Invalid release tag '{}'.", update.tag_name))?;
    let staging_dir = base_dir
        .join("ProjectR_Data")
        .join("updates")
        .join(&safe_tag);
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed creating staging dir {}: {e}", staging_dir.display()))?;

    let downloaded_file = staging_dir.join(&update.asset_name);
    fs::write(&downloaded_file, archive_bytes)
        .map_err(|e| format!("Failed writing {}: {e}", downloaded_file.display()))?;
    fs::write(staging_dir.join("SHA256SUMS.txt"), checksums_txt)
        .map_err(|e| format!("Failed writing SHA256SUMS.txt: {e}"))?;

    let install_dir_str = install_dir.to_string_lossy();
    let downloaded_str = downloaded_file.to_string_lossy();
    let asset_lower = update.asset_name.to_ascii_lowercase();

    let (apply_helper_path, script_body, instructions) = if cfg!(windows) {
        let script_path = staging_dir.join("apply_update.bat");
        let ps_quoted_src = downloaded_str.replace('\'', "''");
        let ps_quoted_dst = install_dir_str.replace('\'', "''");
        let script = if asset_lower.ends_with(".exe") {
            format!(
                "@echo off\r\n\
                 title Project Rv1 Updater (%~nx0)\r\n\
                 echo Waiting for ProjectR-Launcher to close...\r\n\
                 timeout /t 2 /nobreak >nul\r\n\
                 start \"\" \"{downloaded_str}\"\r\n"
            )
        } else {
            format!(
                "@echo off\r\n\
                 title Project Rv1 Updater ({safe_tag})\r\n\
                 echo Waiting for ProjectR-Launcher to close...\r\n\
                 timeout /t 2 /nobreak >nul\r\n\
                 powershell -NoProfile -ExecutionPolicy Bypass -Command \"Expand-Archive -LiteralPath '{ps_quoted_src}' -DestinationPath '{ps_quoted_dst}' -Force\"\r\n\
                 if errorlevel 1 (\r\n\
                   echo Update extraction failed. Close any running ProjectR processes and retry.\r\n\
                   pause\r\n\
                   exit /b 1\r\n\
                 )\r\n\
                 echo Update {safe_tag} applied successfully!\r\n\
                 start \"\" \"{install_dir_str}\\ProjectR-Launcher.exe\"\r\n"
            )
        };
        let msg = format!(
            "Verified SHA-256 ({}...) and staged to {}. Click 'Apply Staged Update & Exit' to install cleanly.",
            &verified_hex[..12],
            downloaded_file.display()
        );
        (script_path, script, msg)
    } else {
        let script_path = staging_dir.join("apply_update.sh");
        let escaped_src = downloaded_str.replace('\'', "'\"'\"'");
        let escaped_dst = install_dir_str.replace('\'', "'\"'\"'");
        let script = format!(
            "#!/usr/bin/env sh\n\
             set -eu\n\
             sleep 2\n\
             tar -xzf '{escaped_src}' -C '{escaped_dst}'\n\
             chmod +x '{escaped_dst}/ProjectR-Launcher' '{escaped_dst}/ProjectR-Backend' '{escaped_dst}/ProjectR-Bot' 2>/dev/null || true\n\
             echo 'Project Rv1 updated to {safe_tag}.'\n"
        );
        let msg = format!(
            "Verified SHA-256 ({}...) and staged to {}. Click 'Apply Staged Update & Exit' or run {}.",
            &verified_hex[..12],
            downloaded_file.display(),
            script_path.display()
        );
        (script_path, script, msg)
    };

    fs::write(&apply_helper_path, script_body)
        .map_err(|e| format!("Failed writing {}: {e}", apply_helper_path.display()))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(&apply_helper_path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = fs::set_permissions(&apply_helper_path, perms);
        }
    }

    clear_skipped_tag(base_dir);

    Ok(StagedUpdateInfo {
        tag_name: update.tag_name.clone(),
        staging_dir,
        downloaded_file,
        sha256_hex: verified_hex,
        apply_helper_path,
        instructions,
    })
}

fn build_github_client(timeout_secs: u64) -> Result<reqwest::blocking::Client, String> {
    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > 5 {
            attempt.error("Too many redirects")
        } else if is_trusted_release_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("Blocked redirect to non-GitHub host")
        }
    });

    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(redirect_policy)
        .user_agent(format!("ProjectR-Launcher/{PROJECTR_RELEASE_TAG}"))
        .build()
        .map_err(|e| format!("Failed initializing HTTPS client: {e}"))
}

pub fn check_github_latest_release(
    current_tag: &str,
    api_url: &str,
    base_dir: &Path,
) -> Result<UpdateCheckOutcome, String> {
    if !is_trusted_release_url(api_url) {
        return Err("Update check refused untrusted release API URL.".to_string());
    }

    let client = build_github_client(15)?;
    let resp = client
        .get(api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .map_err(|e| format!("Failed reaching GitHub Releases API: {e}"))?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!(
            "GitHub Releases API returned HTTP {} ({})",
            status.as_u16(),
            status.canonical_reason().unwrap_or("Error")
        ));
    }

    let payload: GitHubReleasePayload = resp
        .json()
        .map_err(|e| format!("Invalid JSON from GitHub Releases API: {e}"))?;

    evaluate_release_payload(current_tag, &payload, current_target_os(), base_dir)
}

pub fn download_verify_and_stage_update(
    update: &AvailableUpdate,
    base_dir: &Path,
    install_dir: &Path,
) -> Result<StagedUpdateInfo, String> {
    if !is_trusted_release_url(&update.checksum_url) || !is_trusted_release_url(&update.asset_url)
    {
        return Err("Refused untrusted update download URL.".to_string());
    }

    let client = build_github_client(120)?;

    let sums_resp = client
        .get(&update.checksum_url)
        .send()
        .map_err(|e| format!("Failed downloading SHA256SUMS.txt: {e}"))?;
    if !sums_resp.status().is_success() {
        return Err(format!(
            "SHA256SUMS.txt download returned HTTP {}",
            sums_resp.status().as_u16()
        ));
    }
    let sums_bytes = sums_resp
        .bytes()
        .map_err(|e| format!("Failed reading SHA256SUMS.txt body: {e}"))?;
    if sums_bytes.len() > MAX_CHECKSUM_FILE_BYTES {
        return Err("SHA256SUMS.txt exceeded 1 MiB safety limit.".to_string());
    }
    let checksums_txt = String::from_utf8(sums_bytes.to_vec())
        .map_err(|_| "SHA256SUMS.txt is not valid UTF-8.".to_string())?;

    let precheck_sums = parse_sha256sums(&checksums_txt);
    if !precheck_sums.contains_key(&update.asset_name) {
        return Err(format!(
            "SHA256SUMS.txt has no hash entry for '{}'; aborting download.",
            update.asset_name
        ));
    }

    let asset_resp = client
        .get(&update.asset_url)
        .send()
        .map_err(|e| format!("Failed downloading {}: {e}", update.asset_name))?;
    if !asset_resp.status().is_success() {
        return Err(format!(
            "Asset download returned HTTP {}",
            asset_resp.status().as_u16()
        ));
    }
    if let Some(len) = asset_resp.content_length() {
        if len > MAX_UPDATE_ARCHIVE_BYTES as u64 {
            return Err("Update archive exceeds 512 MiB safety cap.".to_string());
        }
    }
    let archive_bytes = asset_resp
        .bytes()
        .map_err(|e| format!("Failed reading update archive stream: {e}"))?;
    if archive_bytes.len() > MAX_UPDATE_ARCHIVE_BYTES {
        return Err("Update archive exceeded 512 MiB safety cap.".to_string());
    }

    stage_verified_update_from_bytes(update, &checksums_txt, &archive_bytes, base_dir, install_dir)
}

pub fn spawn_staged_apply_helper(helper_path: &Path) -> Result<(), String> {
    if !helper_path.is_file() {
        return Err(format!("Missing update helper script: {}", helper_path.display()));
    }
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &helper_path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed starting {}: {e}", helper_path.display()))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        Command::new("sh")
            .arg(helper_path)
            .spawn()
            .map_err(|e| format!("Failed starting {}: {e}", helper_path.display()))?;
        Ok(())
    }
}

pub fn launcher_install_dir() -> PathBuf {
    env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn verify_updater_self_check() -> Result<(), String> {
    if !is_newer_version("V.01.20", "V.01.21") {
        return Err("Updater version comparison failed for V.01.20 -> V.01.21".to_string());
    }
    if is_newer_version("V.01.20", "V.01.20") {
        return Err("Updater falsely marked V.01.20 newer than V.01.20".to_string());
    }

    let sample_bytes = b"ProjectR-Mock-Verified-Archive";
    let expected_hash = compute_sha256_hex(sample_bytes);
    let sums = format!("\u{feff}{expected_hash}  ProjectR-Windows-x64.zip\n");
    let parsed = parse_sha256sums(&sums);
    let parsed_hash = parsed
        .get("ProjectR-Windows-x64.zip")
        .ok_or_else(|| "parse_sha256sums missed ProjectR-Windows-x64.zip".to_string())?;
    verify_sha256_hex(sample_bytes, parsed_hash)?;

    if verify_sha256_hex(b"tampered-bytes", parsed_hash).is_ok() {
        return Err("verify_sha256_hex accepted tampered bytes".to_string());
    }

    let temp_root = env::temp_dir().join(format!("projectr_updater_e2e_{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp_root);
    let payload = GitHubReleasePayload {
        tag_name: "V.01.21".to_string(),
        html_url: "https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/tag/V.01.21".to_string(),
        body: Some("Bug fixes".to_string()),
        prerelease: false,
        draft: false,
        assets: vec![
            GitHubReleaseAsset {
                name: "ProjectR-Windows-x64.zip".to_string(),
                browser_download_url: "https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/V.01.21/ProjectR-Windows-x64.zip".to_string(),
                size: sample_bytes.len() as u64,
            },
            GitHubReleaseAsset {
                name: "SHA256SUMS.txt".to_string(),
                browser_download_url: "https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/V.01.21/SHA256SUMS.txt".to_string(),
                size: sums.len() as u64,
            },
        ],
    };

    let outcome = evaluate_release_payload("V.01.20", &payload, "windows", &temp_root)?;
    let UpdateCheckOutcome::UpdateAvailable(avail) = outcome else {
        let _ = fs::remove_dir_all(&temp_root);
        return Err("Expected UpdateAvailable during updater self-check".to_string());
    };
    let staged = stage_verified_update_from_bytes(&avail, &sums, sample_bytes, &temp_root, &temp_root)?;
    if !staged.downloaded_file.is_file() || !staged.apply_helper_path.is_file() {
        let _ = fs::remove_dir_all(&temp_root);
        return Err("Updater staging did not produce downloaded archive or helper".to_string());
    }
    let _ = fs::remove_dir_all(&temp_root);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_payload(tag: &str) -> GitHubReleasePayload {
        GitHubReleasePayload {
            tag_name: tag.to_string(),
            html_url: format!("https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/tag/{tag}"),
            body: Some("Security & launcher updater improvements".to_string()),
            prerelease: false,
            draft: false,
            assets: vec![
                GitHubReleaseAsset {
                    name: "ProjectR-Setup-Windows-x64.exe".to_string(),
                    browser_download_url: format!("https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/{tag}/ProjectR-Setup-Windows-x64.exe"),
                    size: 1024,
                },
                GitHubReleaseAsset {
                    name: "ProjectR-Windows-x64.zip".to_string(),
                    browser_download_url: format!("https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/{tag}/ProjectR-Windows-x64.zip"),
                    size: 2048,
                },
                GitHubReleaseAsset {
                    name: "ProjectR-macOS-Universal.tar.gz".to_string(),
                    browser_download_url: format!("https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/{tag}/ProjectR-macOS-Universal.tar.gz"),
                    size: 2048,
                },
                GitHubReleaseAsset {
                    name: "ProjectR-Linux-x64.tar.gz".to_string(),
                    browser_download_url: format!("https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/{tag}/ProjectR-Linux-x64.tar.gz"),
                    size: 2048,
                },
                GitHubReleaseAsset {
                    name: "SHA256SUMS.txt".to_string(),
                    browser_download_url: format!("https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/download/{tag}/SHA256SUMS.txt"),
                    size: 512,
                },
            ],
        }
    }

    #[test]
    fn parses_and_compares_release_tags() {
        assert_eq!(parse_release_version("V.01.20"), Some(vec![1, 20]));
        assert_eq!(parse_release_version("v01.21"), Some(vec![1, 21]));
        assert_eq!(parse_release_version("V.02.00"), Some(vec![2]));
        assert!(is_newer_version("V.01.20", "V.01.21"));
        assert!(is_newer_version("V.01.20", "V.02.00"));
        assert!(is_newer_version("V.01.20", "v1.20.1"));
        assert!(!is_newer_version("V.01.20", "V.01.20"));
        assert!(!is_newer_version("V.01.21", "V.01.20"));
        assert!(!is_newer_version("V.01.20", "V.01.20-rc1"));
        assert!(is_newer_version("V.01.20-rc1", "V.01.20"));
    }

    #[test]
    fn selects_correct_asset_per_os() {
        let payload = sample_payload("V.01.21");
        assert_eq!(
            select_asset_for_platform(&payload.assets, "windows").map(|a| a.name.as_str()),
            Some("ProjectR-Windows-x64.zip")
        );
        assert_eq!(
            select_asset_for_platform(&payload.assets, "macos").map(|a| a.name.as_str()),
            Some("ProjectR-macOS-Universal.tar.gz")
        );
        assert_eq!(
            select_asset_for_platform(&payload.assets, "linux").map(|a| a.name.as_str()),
            Some("ProjectR-Linux-x64.tar.gz")
        );
    }

    #[test]
    fn parses_sha256sums_with_bom_and_star_prefix() {
        let raw = "\u{feff}AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA *./ProjectR-Windows-x64.zip\n\
                   bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  ProjectR-Linux-x64.tar.gz\n";
        let map = parse_sha256sums(raw);
        assert_eq!(
            map.get("ProjectR-Windows-x64.zip").map(String::as_str),
            Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
        );
        assert_eq!(
            map.get("ProjectR-Linux-x64.tar.gz").map(String::as_str),
            Some("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
        );
    }

    #[test]
    fn validates_trusted_github_urls_only() {
        assert!(is_trusted_release_url(
            "https://api.github.com/repos/sssssssfhhtgrfeg/Project-Rv1-1.0/releases/latest"
        ));
        assert!(is_trusted_release_url(
            "https://objects.githubusercontent.com/github-production-release-asset-123/foo"
        ));
        assert!(!is_trusted_release_url("http://github.com/foo"));
        assert!(!is_trusted_release_url("https://evil.example.com/foo"));
        assert!(!is_trusted_release_url("https://api.github.com@evil.example.com/foo"));
    }

    #[test]
    fn fails_closed_on_missing_or_mismatched_sha256_and_supports_skip() {
        let root = env::temp_dir().join("projectr_updater_unit_tests");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let payload = sample_payload("V.01.21");
        let outcome = evaluate_release_payload("V.01.20", &payload, "linux", &root).unwrap();
        let avail = match outcome {
            UpdateCheckOutcome::UpdateAvailable(u) => u,
            other => panic!("unexpected outcome: {other:?}"),
        };

        let archive = b"valid-tar-gz-bytes";
        let real_hash = compute_sha256_hex(archive);
        let bad_sums = "0000000000000000000000000000000000000000000000000000000000000000  ProjectR-Linux-x64.tar.gz\n";
        assert!(stage_verified_update_from_bytes(&avail, bad_sums, archive, &root, &root).is_err());

        let missing_sums = format!("{real_hash}  SomeOtherFile.zip\n");
        assert!(stage_verified_update_from_bytes(&avail, &missing_sums, archive, &root, &root).is_err());

        let good_sums = format!("{real_hash}  ProjectR-Linux-x64.tar.gz\n");
        let staged =
            stage_verified_update_from_bytes(&avail, &good_sums, archive, &root, &root).unwrap();
        assert!(staged.downloaded_file.is_file());
        assert!(staged.apply_helper_path.is_file());

        write_skipped_tag(&root, "V.01.21").unwrap();
        let skipped = evaluate_release_payload("V.01.20", &payload, "linux", &root).unwrap();
        assert!(matches!(skipped, UpdateCheckOutcome::Skipped(_)));

        let _ = fs::remove_dir_all(&root);
    }
}
