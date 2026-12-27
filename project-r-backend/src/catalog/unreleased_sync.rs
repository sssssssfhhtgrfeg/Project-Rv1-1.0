//! Era-spanning Unreleased, TBD, Scrapped, and Dev-Only Fortnite Cosmetic Catalog
//! & Isolated Sandbox Mode (`locker_mode = "unreleased_all"`).
//!
//! Strictly isolated from `CleanAll` production/public presets.

use rusqlite::{params, Connection, Result as SqlResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// SQLite DDL for the isolated `unreleased_catalog` table.
pub const UNRELEASED_CATALOG_DDL: &str = r#"
CREATE TABLE IF NOT EXISTS unreleased_catalog (
    template_id            TEXT PRIMARY KEY,
    raw_id                 TEXT NOT NULL,
    backend_type           TEXT NOT NULL,
    category               TEXT NOT NULL,
    display_name           TEXT,
    description            TEXT,
    rarity                 TEXT NOT NULL DEFAULT 'common',
    release_status         TEXT NOT NULL CHECK (release_status IN (
        'UNRELEASED_ENCRYPTED',
        'UNRELEASED_DECRYPTED',
        'TBD_PLACEHOLDER',
        'DEV_NPC_BOSS_ONLY',
        'SCRAPPED_REMOVED'
    )),
    classification_reason  TEXT NOT NULL,
    source                 TEXT NOT NULL,
    icon_url               TEXT,
    has_icon               INTEGER NOT NULL DEFAULT 0,
    has_variants           INTEGER NOT NULL DEFAULT 0,
    variants_json          TEXT NOT NULL DEFAULT '[]',
    gameplay_tags_json     TEXT NOT NULL DEFAULT '[]',
    chapter_era            TEXT NOT NULL,
    first_seen_build       TEXT NOT NULL,
    last_seen_build        TEXT NOT NULL,
    raw_metadata_json      TEXT NOT NULL DEFAULT '{}',
    updated_at             TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_unreleased_status ON unreleased_catalog(release_status);
CREATE INDEX IF NOT EXISTS idx_unreleased_category ON unreleased_catalog(category);
CREATE INDEX IF NOT EXISTS idx_unreleased_era ON unreleased_catalog(chapter_era);
CREATE INDEX IF NOT EXISTS idx_unreleased_build ON unreleased_catalog(first_seen_build, last_seen_build);
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReleaseStatus {
    UnreleasedEncrypted,
    UnreleasedDecrypted,
    TbdPlaceholder,
    DevNpcBossOnly,
    ScrappedRemoved,
}

impl ReleaseStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReleaseStatus::UnreleasedEncrypted => "UNRELEASED_ENCRYPTED",
            ReleaseStatus::UnreleasedDecrypted => "UNRELEASED_DECRYPTED",
            ReleaseStatus::TbdPlaceholder => "TBD_PLACEHOLDER",
            ReleaseStatus::DevNpcBossOnly => "DEV_NPC_BOSS_ONLY",
            ReleaseStatus::ScrappedRemoved => "SCRAPPED_REMOVED",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnreleasedEntry {
    pub template_id: String,
    pub raw_id: String,
    pub backend_type: String,
    pub category: String,
    pub display_name: Option<String>,
    pub description: Option<String>,
    pub rarity: String,
    pub release_status: ReleaseStatus,
    pub classification_reason: String,
    pub source: String,
    pub icon_url: Option<String>,
    pub has_icon: bool,
    pub has_variants: bool,
    pub variants: Value,
    pub gameplay_tags: Vec<String>,
    pub chapter_era: String,
    pub first_seen_build: String,
    pub last_seen_build: String,
    pub raw_metadata: Value,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct UnreleasedFilter {
    pub status: Option<String>,
    pub category: Option<String>,
    pub chapter_era: Option<String>,
    pub build_version: Option<String>,
    pub has_icon: Option<bool>,
    pub has_variants: Option<bool>,
    pub q: Option<String>,
    pub page: Option<usize>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnreleasedPage {
    pub items: Vec<UnreleasedEntry>,
    pub total: usize,
    pub page: usize,
    pub limit: usize,
    pub total_pages: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncSourceReport {
    pub source: String,
    pub ingested: usize,
    pub notes: String,
}

/// Deterministic classifier mapping raw cosmetic/asset IDs and metadata flags
/// into one of the 5 `ReleaseStatus` buckets.
pub fn classify_release_status(
    raw_id: &str,
    display_name: Option<&str>,
    description: Option<&str>,
    tags: &[String],
    is_encrypted: bool,
    is_removed: bool,
) -> (ReleaseStatus, &'static str) {
    let lower_id = raw_id.to_ascii_lowercase();
    let lower_name = display_name.unwrap_or("").trim().to_ascii_lowercase();
    let lower_desc = description.unwrap_or("").trim().to_ascii_lowercase();
    let combined_tags = tags.join(" ").to_ascii_lowercase();
    let combined = format!("{lower_id} {lower_name} {lower_desc} {combined_tags}");

    if is_encrypted
        || combined.contains("encrypted")
        || combined.contains("aes_locked")
        || combined.contains("dynamic_aes")
    {
        return (
            ReleaseStatus::UnreleasedEncrypted,
            "AES-encrypted staging pak reference",
        );
    }

    if is_removed
        || ["scrapped", "removed", "deprecated", "cutcontent", "cut_content", "obsolete", "tcrf"]
            .iter()
            .any(|tok| combined.contains(tok))
    {
        return (
            ReleaseStatus::ScrappedRemoved,
            "Marked scrapped, deprecated, or removed from retail manifests",
        );
    }

    if [
        "cid_npc_",
        "cid_boss_",
        "_npc",
        "_boss",
        "_cine",
        "cinematic",
        "ioguard",
        "henchman",
        "devonly",
        "dev_only",
        "pickaxe_dev",
        "test_god",
        "miniboss",
        "mistmonster",
        "husk_",
    ]
    .iter()
    .any(|tok| lower_id.contains(tok) || lower_desc.contains(tok))
    {
        return (
            ReleaseStatus::DevNpcBossOnly,
            "NPC, boss, cinematic (_CINE), or dev-only definition",
        );
    }

    if lower_name.is_empty()
        || lower_name == "null"
        || lower_name == "tbd"
        || ["tbd", "placeholder", "_test", "test_", "proto", "staging", "do_not_ship", "wip_"]
            .iter()
            .any(|tok| lower_id.contains(tok) || lower_name == *tok)
    {
        return (
            ReleaseStatus::TbdPlaceholder,
            "TBD, placeholder, prototype, or test identifier",
        );
    }

    (
        ReleaseStatus::UnreleasedDecrypted,
        "Present in decrypted manifests without retail release provenance",
    )
}

/// Extract raw unreleased/NPC/TBD/dev IDs scanned from local `.pak` / `.utoc` / `.ucas` paths.
pub fn extract_raw_pak_candidate_ids(virtual_paths: &[String]) -> Vec<String> {
    let prefixes = [
        "CID_TBD_",
        "CID_NPC_",
        "CID_Boss_",
        "EID_",
        "WID_",
        "Wrap_",
        "Kicks_",
        "Shoes_",
        "Sidekick_",
        "Companion_",
        "Sparks_",
        "VehicleCosmetics_",
        "AthenaCharacterItemDefinition",
        "FortHeroType",
    ];
    let mut out = Vec::new();
    for path in virtual_paths {
        let file = path.rsplit('/').next().unwrap_or(path);
        let stem = file.split('.').next().unwrap_or(file);
        let matches_prefix = prefixes.iter().any(|p| stem.starts_with(p));
        let is_flagged = stem.contains("_Test")
            || stem.contains("_NPC")
            || stem.contains("_Boss")
            || stem.contains("_CINE")
            || stem.contains("TBD");
        if matches_prefix && is_flagged {
            out.push(stem.to_string());
        }
    }
    out.sort();
    out.dedup();
    out
}

/// Initialize the SQLite schema for `unreleased_catalog`.
pub fn ensure_unreleased_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(UNRELEASED_CATALOG_DDL)
}

/// Upsert normalized entries into SQLite `unreleased_catalog`.
pub fn upsert_unreleased_entries(conn: &Connection, entries: &[UnreleasedEntry]) -> SqlResult<usize> {
    let mut count = 0usize;
    let mut stmt = conn.prepare(
        r#"
        INSERT INTO unreleased_catalog (
            template_id, raw_id, backend_type, category, display_name, description,
            rarity, release_status, classification_reason, source, icon_url,
            has_icon, has_variants, variants_json, gameplay_tags_json,
            chapter_era, first_seen_build, last_seen_build, raw_metadata_json, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
        ON CONFLICT(template_id) DO UPDATE SET
            display_name = COALESCE(excluded.display_name, unreleased_catalog.display_name),
            release_status = excluded.release_status,
            classification_reason = excluded.classification_reason,
            icon_url = COALESCE(excluded.icon_url, unreleased_catalog.icon_url),
            has_icon = MAX(unreleased_catalog.has_icon, excluded.has_icon),
            has_variants = MAX(unreleased_catalog.has_variants, excluded.has_variants),
            last_seen_build = excluded.last_seen_build,
            updated_at = excluded.updated_at
        "#,
    )?;
    for entry in entries {
        stmt.execute(params![
            entry.template_id,
            entry.raw_id,
            entry.backend_type,
            entry.category,
            entry.display_name,
            entry.description,
            entry.rarity,
            entry.release_status.as_str(),
            entry.classification_reason,
            entry.source,
            entry.icon_url,
            if entry.has_icon { 1i64 } else { 0i64 },
            if entry.has_variants { 1i64 } else { 0i64 },
            serde_json::to_string(&entry.variants).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&entry.gameplay_tags).unwrap_or_else(|_| "[]".into()),
            entry.chapter_era,
            entry.first_seen_build,
            entry.last_seen_build,
            serde_json::to_string(&entry.raw_metadata).unwrap_or_else(|_| "{}".into()),
            entry.updated_at,
        ])?;
        count += 1;
    }
    Ok(count)
}

/// Paginated, filtered in-memory query helper matching `GET /api/catalog/unreleased`.
pub fn filter_and_paginate(all: &[UnreleasedEntry], filter: &UnreleasedFilter) -> UnreleasedPage {
    let status_f = filter.status.as_deref().map(|s| s.trim().to_ascii_uppercase());
    let cat_f = filter.category.as_deref().map(|s| s.trim().to_ascii_lowercase());
    let era_f = filter.chapter_era.as_deref().map(|s| s.trim().to_ascii_uppercase());
    let q_f = filter.q.as_deref().map(|s| s.trim().to_ascii_lowercase());
    let limit = filter.limit.unwrap_or(48).clamp(1, 200);
    let page = filter.page.unwrap_or(1).max(1);

    let matched: Vec<&UnreleasedEntry> = all
        .iter()
        .filter(|e| {
            if let Some(ref st) = status_f {
                if st != "ALL" && e.release_status.as_str() != st {
                    return false;
                }
            }
            if let Some(ref c) = cat_f {
                if c != "all" && e.category.to_ascii_lowercase() != *c {
                    return false;
                }
            }
            if let Some(ref er) = era_f {
                if er != "ALL" && e.chapter_era.to_ascii_uppercase() != *er {
                    return false;
                }
            }
            if let Some(hi) = filter.has_icon {
                if e.has_icon != hi {
                    return false;
                }
            }
            if let Some(hv) = filter.has_variants {
                if e.has_variants != hv {
                    return false;
                }
            }
            if let Some(ref q) = q_f {
                if !q.is_empty() {
                    let hay = format!(
                        "{} {} {} {}",
                        e.template_id,
                        e.raw_id,
                        e.display_name.as_deref().unwrap_or(""),
                        e.category
                    )
                    .to_ascii_lowercase();
                    if !hay.contains(q) {
                        return false;
                    }
                }
            }
            true
        })
        .collect();

    let total = matched.len();
    let total_pages = total.div_ceil(limit).max(1);
    let safe_page = page.min(total_pages);
    let start = (safe_page - 1) * limit;
    let items = matched
        .into_iter()
        .skip(start)
        .take(limit)
        .cloned()
        .collect();

    UnreleasedPage {
        items,
        total,
        page: safe_page,
        limit,
        total_pages,
    }
}

/// Strictly isolated MCP `QueryProfile` injector for `locker_mode = "unreleased_all"`.
/// Never mutates `clean` / `CleanAll` production presets.
pub fn inject_sandbox_items_into_profile(
    locker_mode: &str,
    base_clean_items: &mut BTreeMap<String, Value>,
    unreleased: &[UnreleasedEntry],
) -> usize {
    if locker_mode != "unreleased_all" {
        return 0;
    }
    let mut added = 0usize;
    for entry in unreleased {
        base_clean_items.entry(entry.template_id.clone()).or_insert_with(|| {
            added += 1;
            json!({
                "templateId": entry.template_id,
                "attributes": {
                    "item_seen": true,
                    "favorite": false,
                    "release_status": entry.release_status.as_str(),
                    "sandbox_only": true,
                    "variants": entry.variants,
                },
                "quantity": 1
            })
        });
    }
    added
}

/// Multi-source sync manifest listing the supported upstream feeds.
pub fn configured_sync_sources() -> Vec<SyncSourceReport> {
    vec![
        SyncSourceReport {
            source: "fortnite-api.com".into(),
            ingested: 0,
            notes: "Checks empty shopHistory & missing BP/Crew/Quest provenance".into(),
        },
        SyncSourceReport {
            source: "fnbr.co / fndb.gg".into(),
            ingested: 0,
            notes: "Historical leaked cosmetic manifests and variant tokens".into(),
        },
        SyncSourceReport {
            source: "fortnite.weirdgloop.org / fandom / tcrf.net".into(),
            ingested: 0,
            notes: "Legacy scrapped items, removed files, and _CINE meshes".into(),
        },
        SyncSourceReport {
            source: "local_pak_scanner".into(),
            ingested: 0,
            notes: "Extracts CID_TBD_*, CID_NPC_*, CID_Boss_*, EID_*_Test, WID_*, Kicks_*, Sidekick_*".into(),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_all_five_buckets() {
        assert_eq!(
            classify_release_status("CID_TBD_999", None, None, &[], true, false).0,
            ReleaseStatus::UnreleasedEncrypted
        );
        assert_eq!(
            classify_release_status("CID_NPC_Midas_Boss", Some("Midas"), None, &[], false, false).0,
            ReleaseStatus::DevNpcBossOnly
        );
        assert_eq!(
            classify_release_status("Character_Hero_CINE", Some("Hero"), None, &[], false, false).0,
            ReleaseStatus::DevNpcBossOnly
        );
        assert_eq!(
            classify_release_status("Pickaxe_ID_TBD_Shard", Some("TBD"), None, &[], false, false).0,
            ReleaseStatus::TbdPlaceholder
        );
        assert_eq!(
            classify_release_status("Glider_Legacy_Cut", Some("Old"), None, &[], false, true).0,
            ReleaseStatus::ScrappedRemoved
        );
        assert_eq!(
            classify_release_status("CID_999_FutureLeak", Some("Future"), None, &[], false, false).0,
            ReleaseStatus::UnreleasedDecrypted
        );
    }

    #[test]
    fn isolates_sandbox_profile_from_clean_all() {
        let mut items = BTreeMap::new();
        items.insert("AthenaCharacter:CID_028".into(), json!({ "quantity": 1 }));

        let sample = vec![UnreleasedEntry {
            template_id: "AthenaCharacter:CID_NPC_Test".into(),
            raw_id: "CID_NPC_Test".into(),
            backend_type: "AthenaCharacter".into(),
            category: "Outfits".into(),
            display_name: None,
            description: None,
            rarity: "common".into(),
            release_status: ReleaseStatus::DevNpcBossOnly,
            classification_reason: "NPC".into(),
            source: "local_pak_scanner".into(),
            icon_url: None,
            has_icon: false,
            has_variants: false,
            variants: json!([]),
            gameplay_tags: vec![],
            chapter_era: "CH5".into(),
            first_seen_build: "31.00".into(),
            last_seen_build: "44.10".into(),
            raw_metadata: json!({}),
            updated_at: "2026-12-27T00:00:00Z".into(),
        }];

        assert_eq!(inject_sandbox_items_into_profile("clean", &mut items, &sample), 0);
        assert_eq!(items.len(), 1);

        assert_eq!(
            inject_sandbox_items_into_profile("unreleased_all", &mut items, &sample),
            1
        );
        assert_eq!(items.len(), 2);
    }

    #[test]
    fn paginates_and_filters_accurately() {
        let sample: Vec<UnreleasedEntry> = (0..5)
            .map(|i| UnreleasedEntry {
                template_id: format!("AthenaCharacter:CID_TBD_{i}"),
                raw_id: format!("CID_TBD_{i}"),
                backend_type: "AthenaCharacter".into(),
                category: "Outfits".into(),
                display_name: Some("TBD".into()),
                description: None,
                rarity: "common".into(),
                release_status: if i % 2 == 0 {
                    ReleaseStatus::TbdPlaceholder
                } else {
                    ReleaseStatus::DevNpcBossOnly
                },
                classification_reason: "test".into(),
                source: "metadata".into(),
                icon_url: None,
                has_icon: i % 2 == 0,
                has_variants: false,
                variants: json!([]),
                gameplay_tags: vec![],
                chapter_era: "CH6".into(),
                first_seen_build: "33.00".into(),
                last_seen_build: "44.10".into(),
                raw_metadata: json!({}),
                updated_at: "2026-12-27T00:00:00Z".into(),
            })
            .collect();

        let page = filter_and_paginate(
            &sample,
            &UnreleasedFilter {
                status: Some("TBD_PLACEHOLDER".into()),
                limit: Some(2),
                page: Some(1),
                ..Default::default()
            },
        );
        assert_eq!(page.total, 3);
        assert_eq!(page.items.len(), 2);
        assert_eq!(page.total_pages, 2);
    }

    #[test]
    fn extracts_raw_pak_candidate_ids() {
        let paths = vec![
            "FortniteGame/Content/Athena/Items/Cosmetics/Characters/CID_NPC_Guard.uasset".into(),
            "FortniteGame/Content/Athena/Items/Cosmetics/Characters/CID_028_Athena.uasset".into(),
            "FortniteGame/Content/Athena/Items/Cosmetics/Dances/EID_Wave_Test.uasset".into(),
        ];
        let ids = extract_raw_pak_candidate_ids(&paths);
        assert_eq!(ids, vec!["CID_NPC_Guard", "EID_Wave_Test"]);
    }
}
