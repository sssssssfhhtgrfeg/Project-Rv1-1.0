use project_r_shared::{
    filter_or_substitute_actors, scan_creative_assets_in_pak_dir, write_creative_manifest_file,
    CreativeCatalogManifest, CreativeIslandActorsPayload,
};
use std::fs;
use std::path::{Path, PathBuf};

pub fn resolve_paks_directory(build_or_paks: &str) -> PathBuf {
    let raw = PathBuf::from(build_or_paks.trim());
    if raw.exists() {
        let content_paks = raw.join("FortniteGame").join("Content").join("Paks");
        if content_paks.exists() {
            return content_paks;
        }
        let lower_paks = raw.join("Paks");
        if lower_paks.exists() {
            return lower_paks;
        }
    } else if !build_or_paks.to_ascii_lowercase().contains("paks") {
        return raw.join("FortniteGame").join("Content").join("Paks");
    }
    raw
}

pub fn scan_creative_assets_for_build(
    build_or_paks: &str,
    build_version: &str,
    catalogs_dir: &Path,
) -> Result<(CreativeCatalogManifest, PathBuf), String> {
    let paks_dir = resolve_paks_directory(build_or_paks);
    let manifest = scan_creative_assets_in_pak_dir(&paks_dir, build_version)?;
    let out_path = write_creative_manifest_file(&manifest, catalogs_dir)?;
    Ok((manifest, out_path))
}

pub fn load_creative_manifest(
    catalogs_dir: &Path,
    build_version: &str,
) -> Result<CreativeCatalogManifest, String> {
    let safe_build = build_version
        .trim()
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|', ' '], "_");
    let path = catalogs_dir.join(format!("creative_manifest_{safe_build}.json"));
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Failed reading creative manifest {}: {e}", path.display()))?;
    serde_json::from_str(&raw)
        .map_err(|e| format!("Failed parsing creative manifest {}: {e}", path.display()))
}

#[allow(dead_code)]
pub fn apply_manifest_compatibility_filter(
    payload: &CreativeIslandActorsPayload,
    manifest: &CreativeCatalogManifest,
) -> (CreativeIslandActorsPayload, usize, usize) {
    filter_or_substitute_actors(payload, manifest)
}

pub fn verify_creative_scanner_self_check() -> Result<(), String> {
    let tmp = std::env::temp_dir().join(format!("projectr_launcher_cscan_{}", std::process::id()));
    let paks = tmp.join("FortniteGame").join("Content").join("Paks");
    let catalogs = tmp.join("ProjectR_Data").join("Catalogs");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&paks).map_err(|e| format!("mkdir paks failed: {e}"))?;

    fs::write(
        paks.join("pakchunk0.pak"),
        b"/Game/Creative/Playsets/Prefabs/PID_Pleasant_House_01.PID_Pleasant_House_01\x00/Game/Creative/Devices/CP_Device_Barrier.CP_Device_Barrier_C\x00",
    )
    .map_err(|e| format!("write synthetic pak failed: {e}"))?;

    let (manifest, written) = scan_creative_assets_for_build(
        &tmp.to_string_lossy(),
        "14.60",
        &catalogs,
    )?;
    if manifest.entries.len() < 2 || !written.exists() {
        let _ = fs::remove_dir_all(&tmp);
        return Err("Creative scanner self-check produced insufficient entries".to_string());
    }
    let loaded = load_creative_manifest(&catalogs, "14.60")?;
    if !loaded.contains_asset("PID_Pleasant_House_01") || !loaded.contains_asset("CP_Device_Barrier") {
        let _ = fs::remove_dir_all(&tmp);
        return Err("Creative manifest round-trip missing expected entries".to_string());
    }
    let _ = fs::remove_dir_all(&tmp);
    Ok(())
}
