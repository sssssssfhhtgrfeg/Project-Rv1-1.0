//! Standalone AK47-style locker PNG generator (Module C).
//!
//! Reads ONLY Project R's native `athena` / `common_core` profiles and local
//! cosmetic metadata/icon caches. It has zero dependency on Raika or
//! Fortnite.GG connectors.

use ab_glyph::{Font, FontArc, PxScale, ScaleFont};
use futures_util::future::join_all;
use image::imageops::{self, FilterType};
use imageproc::drawing::draw_filled_rect_mut;
use imageproc::rect::Rect as ImageRect;
use image::{ImageBuffer, Rgba, RgbaImage};
use project_r_shared::{
    compare_locker_items, is_curated_exclusive, is_template_compatible_with_build,
    LockerRenderCategory, LockerRenderItem, LockerRenderQuery, ProjectRConfig,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;

pub const LOCKER_BG: [u8; 3] = [0x0D, 0x0F, 0x14];
pub const HEADER_HEIGHT: u32 = 104;
pub const FOOTER_HEIGHT: u32 = 52;
pub const OUTER_PADDING: u32 = 28;
pub const TILE_SIZE: u32 = 136;
pub const TILE_GAP: u32 = 6;
pub const ICON_SIZE: u32 = 118;
pub const SECTION_GAP: u32 = 14;
pub const ICON_CACHE_DIR: &str = "data/cache/icons";
pub const FORTNITE_API_ICON_ROOT: &str = "https://fortnite-api.com/images/cosmetics";
pub const ICON_FETCH_CONCURRENCY: usize = 16;
pub const MAX_TILES_PER_PAGE: usize = 500;
const RESIZED_ICON_CACHE_LIMIT: usize = 1600;

const EMBEDDED_FONT: &[u8] = include_bytes!("../../assets/fonts/Ubuntu-Light.ttf");

/// Fixed canvas width for a resolved column count.
pub fn canvas_width(columns: u32) -> u32 {
    let cols = columns.max(1);
    OUTER_PADDING * 2 + cols * TILE_SIZE + (cols.saturating_sub(1)) * TILE_GAP
}

/// Full canvas dimensions for a given column count and item count.
pub fn grid_dimensions(columns: u32, item_count: usize) -> (u32, u32) {
    let cols = columns.max(1);
    let width = canvas_width(cols);
    let rows = if item_count == 0 {
        0
    } else {
        (item_count as u32 + cols - 1) / cols
    };
    let grid_height = if rows == 0 {
        0
    } else {
        rows * TILE_SIZE + (rows - 1) * TILE_GAP
    };
    let height = OUTER_PADDING * 2
        + HEADER_HEIGHT
        + SECTION_GAP
        + grid_height
        + SECTION_GAP
        + FOOTER_HEIGHT;
    (width, height)
}

fn hex_rgb(hex: &str) -> [u8; 3] {
    let clean = hex.trim().trim_start_matches('#');
    let parse = |i: usize| u8::from_str_radix(clean.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0);
    [parse(0), parse(2), parse(4)]
}

fn lighten(rgb: [u8; 3], amount: f32) -> [u8; 3] {
    let f = |v: u8| ((v as f32) + (255.0 - v as f32) * amount).round().clamp(0.0, 255.0) as u8;
    [f(rgb[0]), f(rgb[1]), f(rgb[2])]
}

/// Rarity/series gradient palette from top-left to bottom-right.
pub fn tile_palette(rarity: &str, series: Option<&str>) -> ([u8; 3], [u8; 3]) {
    let series_lower = series.unwrap_or("").to_ascii_lowercase();
    if series_lower.contains("icon") {
        return (hex_rgb("#00B4FF"), hex_rgb("#003B66"));
    }
    if series_lower.contains("marvel") {
        return (hex_rgb("#E62429"), hex_rgb("#5A0508"));
    }
    if series_lower.contains("star wars") || series_lower.contains("starwars") {
        return (hex_rgb("#1B2A6B"), hex_rgb("#050818"));
    }
    if series_lower.contains("gaming") {
        return (hex_rgb("#7B2CBF"), hex_rgb("#2B0A4A"));
    }
    if series_lower.contains("dc") {
        return (hex_rgb("#1E5AA8"), hex_rgb("#071C3A"));
    }
    if series_lower.contains("dark") {
        return (hex_rgb("#3B3B4F"), hex_rgb("#0B0B12"));
    }
    if series_lower.contains("shadow") {
        return (hex_rgb("#4A2F6B"), hex_rgb("#12081F"));
    }
    if series_lower.contains("slurp") {
        return (hex_rgb("#2EC4B6"), hex_rgb("#0B4F4A"));
    }
    if series_lower.contains("lava") {
        return (hex_rgb("#FF5A1F"), hex_rgb("#5A1200"));
    }
    if series_lower.contains("frozen") {
        return (hex_rgb("#7FD8FF"), hex_rgb("#154A6B"));
    }
    let lower = rarity.trim().to_ascii_lowercase();
    if lower.contains("legendary") {
        (hex_rgb("#D37819"), hex_rgb("#6E3406"))
    } else if lower.contains("epic") {
        (hex_rgb("#9D4DBB"), hex_rgb("#471A5E"))
    } else if lower.contains("rare") {
        (hex_rgb("#2A8CE2"), hex_rgb("#0F3563"))
    } else if lower.contains("uncommon") {
        (hex_rgb("#56A928"), hex_rgb("#1E460E"))
    } else if lower.contains("mythic") {
        (hex_rgb("#F2C94C"), hex_rgb("#8A5A00"))
    } else if lower.contains("exotic") {
        (hex_rgb("#00B3B3"), hex_rgb("#004D4D"))
    } else {
        (hex_rgb("#8A8F98"), hex_rgb("#3A3E46"))
    }
}

fn is_png_magic(bytes: &[u8]) -> bool {
    bytes.len() >= 8 && bytes[..8] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
}

fn blend_pixel_alpha(img: &mut RgbaImage, x: i32, y: i32, color: [u8; 3], alpha: f32) {
    if x < 0 || y < 0 || x >= img.width() as i32 || y >= img.height() as i32 {
        return;
    }
    let alpha = alpha.clamp(0.0, 1.0);
    if alpha <= 0.0 {
        return;
    }
    let pixel = img.get_pixel_mut(x as u32, y as u32);
    for i in 0..3 {
        let dst = pixel[i] as f32;
        pixel[i] = (color[i] as f32 * alpha + dst * (1.0 - alpha)).round().clamp(0.0, 255.0) as u8;
    }
    pixel[3] = 255;
}

fn fill_rect(img: &mut RgbaImage, x: i32, y: i32, w: u32, h: u32, color: [u8; 4]) {
    if color[3] == 255 && x >= 0 && y >= 0 && w > 0 && h > 0 {
        draw_filled_rect_mut(
            img,
            ImageRect::at(x, y).of_size(w, h),
            Rgba([color[0], color[1], color[2], 255]),
        );
        return;
    }
    let alpha = color[3] as f32 / 255.0;
    for yy in y..(y + h as i32) {
        for xx in x..(x + w as i32) {
            blend_pixel_alpha(img, xx, yy, [color[0], color[1], color[2]], alpha);
        }
    }
}

fn fill_rounded_rect(img: &mut RgbaImage, x: i32, y: i32, w: u32, h: u32, radius: u32, color: [u8; 4]) {
    let alpha = color[3] as f32 / 255.0;
    let r = radius.min(w / 2).min(h / 2) as i32;
    for yy in 0..h as i32 {
        for xx in 0..w as i32 {
            let inside = if r <= 0 {
                true
            } else {
                let cx = if xx < r {
                    r - xx
                } else if xx >= w as i32 - r {
                    xx - (w as i32 - r - 1)
                } else {
                    0
                };
                let cy = if yy < r {
                    r - yy
                } else if yy >= h as i32 - r {
                    yy - (h as i32 - r - 1)
                } else {
                    0
                };
                cx * cx + cy * cy <= r * r
            };
            if inside {
                blend_pixel_alpha(img, x + xx, y + yy, [color[0], color[1], color[2]], alpha);
            }
        }
    }
}

fn draw_gradient_tile(img: &mut RgbaImage, x: u32, y: u32, top: [u8; 3], bottom: [u8; 3]) {
    for py in 0..TILE_SIZE {
        let t = py as f32 / (TILE_SIZE - 1) as f32;
        let row_color = [
            (top[0] as f32 + (bottom[0] as f32 - top[0] as f32) * t).round() as u8,
            (top[1] as f32 + (bottom[1] as f32 - top[1] as f32) * t).round() as u8,
            (top[2] as f32 + (bottom[2] as f32 - top[2] as f32) * t).round() as u8,
        ];
        for px in 0..TILE_SIZE {
            let gx = x + px;
            let gy = y + py;
            if gx < img.width() && gy < img.height() {
                let pixel = img.get_pixel_mut(gx, gy);
                *pixel = Rgba([row_color[0], row_color[1], row_color[2], 255]);
            }
        }
    }
}

/// Draw the 2px inner highlight border.
fn draw_tile_border(img: &mut RgbaImage, x: u32, y: u32, color: [u8; 3]) {
    let highlight = lighten(color, 0.45);
    for py in 0..TILE_SIZE {
        for px in 0..TILE_SIZE {
            let edge = px < 2 || py < 2 || px >= TILE_SIZE - 2 || py >= TILE_SIZE - 2;
            if edge {
                blend_pixel_alpha(img, (x + px) as i32, (y + py) as i32, highlight, 0.82);
            }
        }
    }
}

struct TextPainter {
    font: FontArc,
}

impl TextPainter {
    fn new() -> Self {
        Self {
            font: FontArc::try_from_slice(EMBEDDED_FONT).expect("embedded Ubuntu font is valid"),
        }
    }

    fn width(&self, text: &str, px: f32) -> f32 {
        let scaled = self.font.as_scaled(PxScale::from(px));
        text.chars()
            .map(|ch| scaled.h_advance(self.font.glyph_id(ch)))
            .sum()
    }

    fn fit_size(&self, text: &str, start_px: f32, min_px: f32, max_width: f32) -> f32 {
        let mut size = start_px;
        while size > min_px && self.width(text, size) > max_width {
            size -= 0.5;
        }
        size
    }

    fn fit_text(&self, text: &str, start_px: f32, min_px: f32, max_width: f32) -> (String, f32) {
        let size = self.fit_size(text, start_px, min_px, max_width);
        if self.width(text, size) <= max_width {
            return (text.to_string(), size);
        }
        let mut chars: Vec<char> = text.chars().collect();
        while chars.len() > 2 && self.width(&format!("{}…", chars.iter().collect::<String>()), size) > max_width {
            chars.pop();
        }
        (format!("{}…", chars.iter().collect::<String>()), size)
    }

    fn draw(&self, img: &mut RgbaImage, x: f32, y: f32, px: f32, color: [u8; 4], text: &str, bold: bool) {
        if text.is_empty() {
            return;
        }
        let scale = PxScale::from(px);
        let scaled = self.font.as_scaled(scale);
        let ascent = scaled.ascent();
        let alpha = color[3] as f32 / 255.0;
        for pass in 0..if bold { 2 } else { 1 } {
            let mut caret = x + pass as f32 * (px / 22.0).max(0.8);
            for ch in text.chars() {
                let glyph_id = self.font.glyph_id(ch);
                let glyph = glyph_id.with_scale_and_position(scale, ab_glyph::point(caret, y + ascent));
                if let Some(outlined) = self.font.outline_glyph(glyph) {
                    let bounds = outlined.px_bounds();
                    outlined.draw(|gx, gy, coverage| {
                        let px_x = bounds.min.x.round() as i32 + gx as i32;
                        let px_y = bounds.min.y.round() as i32 + gy as i32;
                        blend_pixel_alpha(
                            img,
                            px_x,
                            px_y,
                            [color[0], color[1], color[2]],
                            alpha * coverage,
                        );
                    });
                }
                caret += scaled.h_advance(glyph_id);
            }
        }
    }

    fn draw_right(&self, img: &mut RgbaImage, right_x: f32, y: f32, px: f32, color: [u8; 4], text: &str, bold: bool) {
        let w = self.width(text, px);
        self.draw(img, right_x - w, y, px, color, text, bold);
    }
}

fn parse_stat_number(value: Option<&Value>) -> Option<u64> {
    match value {
        Some(Value::Number(n)) => n.as_u64().or_else(|| n.as_i64().map(|v| v.max(0) as u64)),
        Some(Value::String(s)) => s.trim().parse::<u64>().ok(),
        _ => None,
    }
}

fn parse_ordinal(raw: Option<&str>) -> Option<i32> {
    let text = raw?.trim().to_ascii_lowercase();
    if text.is_empty() {
        return None;
    }
    if let Ok(n) = text.parse::<i32>() {
        return if n > 0 { Some(n) } else { None };
    }
    let digits: String = text
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse::<i32>().ok().filter(|n| *n > 0)
}

fn prettify_bare_id(bare: &str) -> String {
    let cleaned = bare
        .trim()
        .trim_start_matches("CID_")
        .trim_start_matches("BID_")
        .trim_start_matches("EID_")
        .trim_start_matches("Pickaxe_")
        .trim_start_matches("Glider_")
        .trim_start_matches("Wrap_")
        .trim_start_matches("LSID_")
        .trim_start_matches("MusicPack_");
    let words: Vec<String> = cleaned
        .split(|c: char| c == '_' || c == '-' || c == ' ')
        .filter(|w| !w.is_empty() && !w.chars().all(|c| c.is_ascii_digit()))
        .map(|word| {
            let lower = word.to_ascii_lowercase();
            let mut chars = lower.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect();
    if words.is_empty() {
        bare.to_string()
    } else {
        words.join(" ")
    }
}

fn category_dir_for_prefix(prefix: &str) -> &'static str {
    match prefix {
        "AthenaBackpack" | "AthenaPetCarrier" => "backblings",
        "AthenaPickaxe" => "pickaxes",
        "AthenaGlider" => "gliders",
        "AthenaSkyDiveContrail" => "contrails",
        "AthenaDance" | "AthenaSpray" | "AthenaEmoji" => "emotes",
        "AthenaItemWrap" => "wraps",
        "AthenaMusicPack" => "music_packs",
        "AthenaLoadingScreen" => "loading_screens",
        "AthenaShoe" | "CosmeticShoes" => "shoes",
        _ => "outfits",
    }
}

fn variant_count_for(item_attributes: &Value, manifest_variants: &[project_r_shared::AssetVariantInfo]) -> u32 {
    let mut from_attrs = 0u32;
    if let Some(channels) = item_attributes.get("variants").and_then(Value::as_array) {
        for channel in channels {
            let owned = channel
                .get("owned")
                .and_then(Value::as_array)
                .map(|a| a.len() as u32)
                .unwrap_or(0);
            if owned > 1 {
                from_attrs += owned - 1;
            }
        }
    }
    if from_attrs > 0 {
        return from_attrs.min(99);
    }
    if manifest_variants.len() > 1 {
        return (manifest_variants.len() as u32 - 1).min(99);
    }
    0
}

struct NativeRenderStats {
    display_name: String,
    account_level: u64,
    total_cosmetics: usize,
    vbucks: i64,
    founder: bool,
    subtitle: String,
}

fn native_render_stats(vault: &project_r_shared::AccountVault, config: &ProjectRConfig) -> NativeRenderStats {
    let athena = vault.profiles.get("athena");
    let athena_attrs = athena.and_then(|p| p.stats.get("attributes"));
    let attr_u64 = |key: &str| parse_stat_number(athena_attrs.and_then(|a| a.get(key)));
    let account_level = attr_u64("accountLevel")
        .or_else(|| attr_u64("book_level"))
        .or_else(|| attr_u64("level"))
        .unwrap_or_else(|| u64::from(vault.battle_pass_level.max(1)))
        .max(1);

    let total_cosmetics = athena
        .map(|p| {
            p.items
                .values()
                .filter(|item| {
                    let prefix = item.template_id.split(':').next().unwrap_or("");
                    prefix != "CosmeticLocker" && prefix != "Currency"
                })
                .count()
        })
        .unwrap_or(0);

    let common_core = vault.profiles.get("common_core");
    let mut vbucks_sum = 0i64;
    if let Some(cc) = common_core {
        for (key, item) in &cc.items {
            if key.starts_with("Currency:Mtx") || item.template_id.starts_with("Currency:Mtx") {
                vbucks_sum += item.quantity.max(0);
            }
        }
    }
    let vbucks = if vbucks_sum > 0 {
        vbucks_sum
    } else {
        vault.vbucks.max(0)
    };

    let has_founder_item = |profile: Option<&project_r_shared::McpProfile>| {
        profile
            .map(|p| {
                p.items.values().any(|item| {
                    let lower = item.template_id.to_ascii_lowercase();
                    lower.contains("founder") || lower.contains("founderumbrella") || lower.contains("founderglider")
                })
            })
            .unwrap_or(false)
    };
    let founder = has_founder_item(athena) || has_founder_item(common_core);

    let subtitle = if config.project.name.trim().is_empty() {
        "PROJECT R".to_string()
    } else {
        format!(
            "{} · {}",
            config.project.name.trim(),
            config.project.supported_version_range.trim()
        )
    };

    NativeRenderStats {
        display_name: if vault.display_name.trim().is_empty() {
            "Player".to_string()
        } else {
            vault.display_name.trim().to_string()
        },
        account_level,
        total_cosmetics,
        vbucks,
        founder,
        subtitle,
    }
}

struct RenderCandidate {
    render: LockerRenderItem,
    local_paths: Vec<PathBuf>,
}

fn collect_render_candidates(
    vault: &project_r_shared::AccountVault,
    manifest: &[project_r_shared::AssetManifestEntry],
    query: &LockerRenderQuery,
) -> (Vec<RenderCandidate>, HashMap<String, usize>) {
    let mut manifest_by_bare: HashMap<String, &project_r_shared::AssetManifestEntry> = HashMap::new();
    for entry in manifest {
        manifest_by_bare.insert(entry.bare_id.trim().to_ascii_lowercase(), entry);
        manifest_by_bare.insert(
            entry.template_id.trim().to_ascii_lowercase(),
            entry,
        );
    }

    let mut counts: HashMap<String, usize> = HashMap::new();
    for key in ["AthenaCharacter", "AthenaBackpack", "AthenaPickaxe", "AthenaDance"] {
        counts.insert(key.to_string(), 0);
    }

    let Some(athena) = vault.profiles.get("athena") else {
        return (Vec::new(), counts);
    };

    let mut candidates = Vec::new();
    let mut seen = HashSet::new();
    for item in athena.items.values() {
        let template_id = item.template_id.trim();
        if template_id.is_empty() || !seen.insert(template_id.to_string()) {
            continue;
        }
        let Some((prefix, bare_raw)) = template_id.split_once(':') else {
            continue;
        };
        if matches!(
            prefix,
            "CosmeticLocker" | "Currency" | "CosmeticVariantToken" | "HomebaseBannerColor"
        ) {
            continue;
        }
        if crate::locker_checker::is_hidden_locker_cosmetic(template_id) {
            continue;
        }
        if !is_template_compatible_with_build(template_id, query.target_build.as_deref()) {
            continue;
        }
        let builtin_emote = prefix == "AthenaDance"
            && crate::locker_checker::is_parent_attached_built_in_emote(template_id);
        if builtin_emote {
            *counts.entry("BuiltInEmotes".to_string()).or_insert(0) += 1;
        } else if let Some(counter) = counts.get_mut(prefix) {
            *counter += 1;
        }

        let bare_lower = bare_raw.trim().to_ascii_lowercase();
        let entry = manifest_by_bare
            .get(&bare_lower)
            .copied()
            .or_else(|| manifest_by_bare.get(&template_id.to_ascii_lowercase()).copied());

        let category_key = match prefix {
            "AthenaCharacter" => "AthenaCharacter",
            "AthenaBackpack" | "AthenaPetCarrier" => "AthenaBackpack",
            "AthenaPickaxe" => "AthenaPickaxe",
            "AthenaGlider" => "AthenaGlider",
            "AthenaDance" => "AthenaDance",
            "AthenaSpray" => "AthenaSpray",
            "AthenaEmoji" => "AthenaEmoji",
            "AthenaItemWrap" => "AthenaItemWrap",
            "AthenaSkyDiveContrail" => "AthenaSkyDiveContrail",
            "AthenaShoe" | "CosmeticShoes" => "AthenaShoe",
            other => other,
        };
        let display_name = entry
            .map(|e| e.name.trim())
            .filter(|n| !n.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| prettify_bare_id(bare_raw));
        let rarity = entry
            .map(|e| e.rarity_backend.clone())
            .filter(|r| !r.trim().is_empty())
            .unwrap_or_else(|| "EFortRarity::Common".to_string());
        let series = entry.and_then(|e| e.series_backend.clone());
        let chapter = entry.and_then(|e| parse_ordinal(e.chapter.as_deref()));
        let season = entry.and_then(|e| parse_ordinal(e.season.as_deref()));
        let manifest_variants = entry.map(|e| e.variants.as_slice()).unwrap_or(&[]);
        let variant_count = variant_count_for(&item.attributes, manifest_variants);
        let exclusive = entry.map(|e| e.exclusive).unwrap_or(false) || is_curated_exclusive(bare_raw) || is_curated_exclusive(template_id);
        let icon_url = entry.and_then(|e| e.source_png_url.clone());

        let render = LockerRenderItem {
            template_id: template_id.to_string(),
            bare_id: bare_raw.to_string(),
            display_name,
            category_key: category_key.to_string(),
            rarity,
            series,
            chapter,
            season,
            variant_count,
            exclusive,
            builtin_emote,
            icon_url,
        };

        let mut local_paths = Vec::new();
        if let Some(entry) = entry {
            if !entry.local_png_path.trim().is_empty() {
                local_paths.push(PathBuf::from(entry.local_png_path.trim()));
            }
        }
        let cat_dir = category_dir_for_prefix(prefix);
        local_paths.push(PathBuf::from(format!("cache/assets/png/{cat_dir}/{bare_lower}.png")));
        local_paths.push(PathBuf::from(format!("cache/cosmetics/icons/{bare_lower}.png")));
        if let Ok(extra_dir) = std::env::var("PROJECTR_PAK_ICON_DIR") {
            let dir = extra_dir.trim();
            if !dir.is_empty() {
                local_paths.push(PathBuf::from(dir).join(format!("{bare_lower}.png")));
                local_paths.push(PathBuf::from(dir).join(format!("{prefix}_{bare_lower}.png")));
            }
        }
        for dir in ["data/extracted", "data/extracted_paks", "data/pak_icons", "cache/pak_icons"] {
            local_paths.push(PathBuf::from(dir).join(format!("{bare_lower}.png")));
            local_paths.push(PathBuf::from(dir).join("icons").join(format!("{bare_lower}.png")));
            local_paths.push(PathBuf::from(dir).join(cat_dir).join(format!("{bare_lower}.png")));
        }
        candidates.push(RenderCandidate {
            render,
            local_paths,
        });
    }

    // Target build / category filtering.
    candidates.retain(|candidate| query.category.matches(&candidate.render));
    candidates.sort_by(|a, b| compare_locker_items(&a.render, &b.render, query.sort_by));
    (candidates, counts)
}

fn icon_cache_file_names(template_id: &str, bare_id: &str) -> Vec<String> {
    let mut names = Vec::new();
    let exact = format!("{template_id}.png");
    names.push(exact.clone());
    if cfg!(windows) || exact.contains(':') {
        names.push(format!("{}.png", template_id.replace(':', "_")));
    }
    names.push(format!("{}.png", bare_id.trim().to_ascii_lowercase()));
    names
}

fn read_local_png(path: &Path) -> Option<Vec<u8>> {
    let bytes = fs::read(path).ok()?;
    if is_png_magic(&bytes) {
        Some(bytes)
    } else {
        None
    }
}

fn allowed_icon_url(url: &str) -> bool {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") || !lower.contains(".png") {
        return false;
    }
    let host = lower["https://".len()..].split('/').next().unwrap_or("");
    host == "fortnite-api.com" || host == "fortnite.gg"
}

fn fallback_icon_url(template_id: &str) -> Option<String> {
    let (prefix, bare) = template_id.split_once(':')?;
    let bare_lower = bare.trim().to_ascii_lowercase();
    if bare_lower.is_empty() || bare_lower.contains("..") || bare_lower.contains('/') {
        return None;
    }
    let kind = match prefix {
        "VehicleCosmetics_Skin" | "VehicleCosmetics_Body" | "VehicleCosmetics_Wheel" => "cars",
        "SparksGuitar" | "SparksBass" | "SparksDrum" | "SparksKeyboard" | "SparksMic" => "instruments",
        "SparksSong" => "tracks",
        _ => "br",
    };
    Some(format!("{FORTNITE_API_ICON_ROOT}/{kind}/{bare_lower}/icon.png"))
}

async fn fetch_icon_bytes(client: &reqwest::Client, template_id: &str, source_url: Option<&str>) -> Option<Vec<u8>> {
    let mut urls = Vec::new();
    if let Some(url) = source_url.filter(|u| allowed_icon_url(u)) {
        urls.push(url.trim().to_string());
    }
    if let Some(url) = fallback_icon_url(template_id) {
        if !urls.iter().any(|existing| existing == &url) {
            urls.push(url);
        }
    }
    for url in urls {
        let Ok(resp) = client.get(&url).timeout(Duration::from_secs(10)).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        if is_png_magic(&bytes) {
            return Some(bytes.to_vec());
        }
    }
    None
}

#[derive(Clone)]
pub struct LockerRenderService {
    http: reqwest::Client,
    icon_dir: PathBuf,
    allow_network: bool,
    icon_cache: Arc<std::sync::Mutex<HashMap<String, Arc<Vec<u8>>>>>,
}

impl LockerRenderService {
    pub fn new() -> Self {
        Self::with_options(PathBuf::from(ICON_CACHE_DIR), true)
    }

    #[cfg(test)]
    pub fn offline(icon_dir: impl Into<PathBuf>) -> Self {
        Self::with_options(icon_dir.into(), false)
    }

    pub fn with_options(icon_dir: PathBuf, allow_network: bool) -> Self {
        let _ = fs::create_dir_all(&icon_dir);
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(5))
            .user_agent(format!("ProjectR-LockerRenderer/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            icon_dir,
            allow_network,
            icon_cache: Arc::new(std::sync::Mutex::new(HashMap::new())),
        }
    }

    fn load_local_icon(&self, candidate: &RenderCandidate) -> Option<Vec<u8>> {
        for name in icon_cache_file_names(&candidate.render.template_id, &candidate.render.bare_id) {
            if let Some(bytes) = read_local_png(&self.icon_dir.join(name)) {
                return Some(bytes);
            }
        }
        for path in &candidate.local_paths {
            if let Some(bytes) = read_local_png(path) {
                return Some(bytes);
            }
        }
        None
    }

    async fn resolve_icons(&self, candidates: &[RenderCandidate]) -> Vec<Option<Vec<u8>>> {
        let mut icons: Vec<Option<Vec<u8>>> = vec![None; candidates.len()];
        let mut missing: Vec<(usize, String, Option<String>)> = Vec::new();
        for (index, candidate) in candidates.iter().enumerate() {
            if let Some(bytes) = self.load_local_icon(candidate) {
                icons[index] = Some(bytes);
            } else if self.allow_network {
                missing.push((
                    index,
                    candidate.render.template_id.clone(),
                    candidate.render.icon_url.clone(),
                ));
            }
        }
        if missing.is_empty() {
            return icons;
        }

        let semaphore = Arc::new(Semaphore::new(ICON_FETCH_CONCURRENCY));
        let fetch_futures = missing.into_iter().map(|(index, template_id, source_url)| {
            let semaphore = semaphore.clone();
            let client = self.http.clone();
            let icon_dir = self.icon_dir.clone();
            async move {
                let _permit = semaphore.acquire().await.ok();
                let bytes = fetch_icon_bytes(&client, &template_id, source_url.as_deref()).await;
                if let Some(ref png) = bytes {
                    let _ = fs::create_dir_all(&icon_dir);
                    let (_, bare) = template_id.split_once(':').unwrap_or(("", ""));
                    for name in icon_cache_file_names(&template_id, bare) {
                        let path = icon_dir.join(&name);
                        if !path.exists() {
                            let _ = fs::write(&path, png);
                        }
                    }
                }
                (index, bytes)
            }
        });
        for (index, bytes) in join_all(fetch_futures).await {
            icons[index] = bytes;
        }
        icons
    }

    /// Render one page of a locker PNG from native `athena` + `common_core` profiles.
    pub async fn render_from_vault(
        &self,
        vault: &project_r_shared::AccountVault,
        store: &crate::db::VaultStore,
        config: &ProjectRConfig,
        query: &LockerRenderQuery,
    ) -> Result<LockerRenderOutput, String> {
        let manifest = store.list_asset_manifest().unwrap_or_default();
        let (candidates, counts) = collect_render_candidates(vault, &manifest, query);
        let total_matches = candidates.len();
        let total_pages = if total_matches == 0 {
            1
        } else {
            (total_matches + MAX_TILES_PER_PAGE - 1) / MAX_TILES_PER_PAGE
        };
        let page = query.page.unwrap_or(1).clamp(1, total_pages as u32);
        let start = (page as usize - 1) * MAX_TILES_PER_PAGE;
        let page_candidates: Vec<RenderCandidate> = candidates
            .into_iter()
            .skip(start)
            .take(MAX_TILES_PER_PAGE)
            .collect();
        let stats = native_render_stats(vault, config);
        let columns = query.resolved_columns(page_candidates.len());
        let icons = self.resolve_icons(&page_candidates).await;

        let tiles: Vec<RenderTile> = page_candidates
            .into_iter()
            .zip(icons.into_iter())
            .map(|(candidate, icon)| RenderTile {
                season_label: candidate.render.season_label(),
                render: candidate.render,
                icon,
            })
            .collect();

        let input = CompositeInput {
            stats,
            category: query.category.clone(),
            shown_count: tiles.len(),
            columns,
            tiles,
            counts,
            show_names: query.show_names,
            show_season_badges: query.show_season_badges,
            show_variant_counts: query.show_variant_counts,
            generated_at: chrono::Utc::now().format("%Y-%m-%d %H:%M UTC").to_string(),
            icon_cache: self.icon_cache.clone(),
        };

        let png = tokio::task::spawn_blocking(move || composite_locker_png(&input))
            .await
            .map_err(|e| format!("Locker PNG render task failed: {e}"))??;
        Ok(LockerRenderOutput {
            png,
            total_matches,
            page,
            total_pages: total_pages as u32,
            page_size: MAX_TILES_PER_PAGE as u32,
        })
    }
}

#[derive(Debug, Clone)]
pub struct LockerRenderOutput {
    pub png: Vec<u8>,
    pub total_matches: usize,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
}

impl Default for LockerRenderService {
    fn default() -> Self {
        Self::new()
    }
}

struct RenderTile {
    render: LockerRenderItem,
    icon: Option<Vec<u8>>,
    season_label: Option<String>,
}

struct CompositeInput {
    stats: NativeRenderStats,
    category: LockerRenderCategory,
    shown_count: usize,
    columns: u32,
    tiles: Vec<RenderTile>,
    counts: HashMap<String, usize>,
    show_names: bool,
    show_season_badges: bool,
    show_variant_counts: bool,
    generated_at: String,
    icon_cache: Arc<std::sync::Mutex<HashMap<String, Arc<Vec<u8>>>>>,
}

fn composite_locker_png(input: &CompositeInput) -> Result<Vec<u8>, String> {
    let columns = input.columns.max(1);
    let (width, height) = grid_dimensions(columns, input.shown_count);
    let mut img: RgbaImage = ImageBuffer::from_pixel(width, height, Rgba([LOCKER_BG[0], LOCKER_BG[1], LOCKER_BG[2], 255]));
    let painter = TextPainter::new();

    let pad = OUTER_PADDING as i32;
    let header_top = pad;
    let header_bottom = header_top + HEADER_HEIGHT as i32;

    // ----- Header banner (104px) -----
    let category_label = input.category.label();
    let title = format!(
        "{}'s {} ({})",
        input.stats.display_name, category_label, input.shown_count
    );
    let branding_width = 236.0;
    let title_max_width = (width as f32 - pad as f32 * 2.0 - branding_width).max(160.0);
    let (title_text, title_size) = painter.fit_text(&title, 26.0, 14.0, title_max_width);
    painter.draw(
        &mut img,
        pad as f32,
        header_top as f32 + 2.0,
        title_size,
        [255, 255, 255, 255],
        &title_text,
        true,
    );

    // Stat pills row.
    let mut pills: Vec<String> = vec![
        format!("Account Level {}", input.stats.account_level),
        format!("Total Cosmetics {}", input.stats.total_cosmetics),
        format!("V-Bucks {}", input.stats.vbucks),
    ];
    if input.stats.founder {
        pills.push("Founder".to_string());
    }
    let mut pill_x = pad as f32;
    let pill_y = header_top as f32 + 50.0;
    let pill_h = 26.0;
    for pill in pills {
        let text_width = painter.width(&pill, 12.0);
        let pill_w = text_width + 20.0;
        if pill_x + pill_w > width as f32 - pad as f32 - branding_width + 24.0 {
            break;
        }
        fill_rounded_rect(
            &mut img,
            pill_x.round() as i32,
            pill_y.round() as i32,
            pill_w.ceil() as u32,
            pill_h as u32,
            10,
            [44, 46, 54, 230],
        );
        painter.draw(
            &mut img,
            pill_x + 10.0,
            pill_y + 4.0,
            12.0,
            [235, 237, 242, 255],
            &pill,
            false,
        );
        pill_x += pill_w + 8.0;
    }

    // Right branding: 52x52 emblem + PROJECT R + server subtitle.
    let emblem_size = 52u32;
    let emblem_x = width.saturating_sub(OUTER_PADDING + emblem_size) as i32;
    let emblem_y = header_top + 6;
    let emblem_top = hex_rgb("#0A84FF");
    let emblem_bottom = hex_rgb("#5E5CE6");
    for py in 0..emblem_size {
        let t = py as f32 / (emblem_size - 1) as f32;
        let color = [
            (emblem_top[0] as f32 + (emblem_bottom[0] as f32 - emblem_top[0] as f32) * t) as u8,
            (emblem_top[1] as f32 + (emblem_bottom[1] as f32 - emblem_top[1] as f32) * t) as u8,
            (emblem_top[2] as f32 + (emblem_bottom[2] as f32 - emblem_top[2] as f32) * t) as u8,
        ];
        for px in 0..emblem_size {
            let x = emblem_x + px as i32;
            let y = emblem_y + py as i32;
            if x >= 0 && y >= 0 && x < width as i32 && y < height as i32 {
                *img.get_pixel_mut(x as u32, y as u32) = Rgba([color[0], color[1], color[2], 255]);
            }
        }
    }
    fill_rounded_rect(&mut img, emblem_x, emblem_y, emblem_size, emblem_size, 10, [255, 255, 255, 18]);
    let r_size = 26.0;
    let r_width = painter.width("R", r_size);
    painter.draw(
        &mut img,
        emblem_x as f32 + (emblem_size as f32 - r_width) / 2.0,
        emblem_y as f32 + 8.0,
        r_size,
        [255, 255, 255, 255],
        "R",
        true,
    );
    let brand_right = emblem_x as f32 - 12.0;
    painter.draw_right(
        &mut img,
        brand_right,
        header_top as f32 + 10.0,
        17.0,
        [245, 247, 250, 255],
        "PROJECT R",
        true,
    );
    let subtitle = if painter.width(&input.stats.subtitle, 11.0) > 164.0 {
        painter.fit_text(&input.stats.subtitle, 11.0, 8.0, 164.0).0
    } else {
        input.stats.subtitle.clone()
    };
    painter.draw_right(
        &mut img,
        brand_right,
        header_top as f32 + 34.0,
        11.0,
        [142, 146, 156, 255],
        &subtitle,
        false,
    );

    // Subtle divider under the header.
    fill_rect(
        &mut img,
        pad,
        header_bottom - 1,
        width.saturating_sub(OUTER_PADDING * 2),
        1,
        [255, 255, 255, 20],
    );

    // ----- Cosmetic tile grid -----
    let grid_y = header_top + HEADER_HEIGHT as i32 + SECTION_GAP as i32;
    let cols = columns as i32;
    for (index, tile) in input.tiles.iter().enumerate() {
        let col = index as i32 % cols;
        let row = index as i32 / cols;
        let x = pad + col * (TILE_SIZE as i32 + TILE_GAP as i32);
        let y = grid_y + row * (TILE_SIZE as i32 + TILE_GAP as i32);
        let (top, bottom) = tile_palette(&tile.render.rarity, tile.render.series.as_deref());
        draw_gradient_tile(&mut img, x as u32, y as u32, top, bottom);

        // Centered 118x118 icon; fallback tile when unavailable.
        let cache_key = tile.render.template_id.clone();
        let cached = input
            .icon_cache
            .lock()
            .ok()
            .and_then(|cache| cache.get(&cache_key).cloned());
        let resized_rgba = cached.or_else(|| {
            let bytes = tile.icon.as_deref()?;
            let decoded = image::load_from_memory(bytes).ok()?;
            let resized = imageops::resize(
                &decoded.to_rgba8(),
                ICON_SIZE,
                ICON_SIZE,
                FilterType::Triangle,
            );
            let raw = Arc::new(resized.into_raw());
            if let Ok(mut cache) = input.icon_cache.lock() {
                if cache.len() >= RESIZED_ICON_CACHE_LIMIT {
                    cache.clear();
                }
                cache.insert(cache_key, raw.clone());
            }
            Some(raw)
        });
        match resized_rgba {
            Some(raw) => {
                let ox = x + ((TILE_SIZE - ICON_SIZE) / 2) as i32;
                let oy = y + ((TILE_SIZE - ICON_SIZE) / 2) as i32;
                for (pixel_index, pixel) in raw.chunks_exact(4).enumerate() {
                    let px = (pixel_index as u32) % ICON_SIZE;
                    let py = (pixel_index as u32) / ICON_SIZE;
                    let gx = ox + px as i32;
                    let gy = oy + py as i32;
                    if gx < 0 || gy < 0 || gx >= img.width() as i32 || gy >= img.height() as i32 {
                        continue;
                    }
                    let a = pixel[3] as f32 / 255.0;
                    if a > 0.0 {
                        blend_pixel_alpha(&mut img, gx, gy, [pixel[0], pixel[1], pixel[2]], a);
                    }
                }
            }
            None => {
                let box_size = 74u32;
                let bx = x + ((TILE_SIZE - box_size) / 2) as i32;
                let by = y + ((TILE_SIZE - box_size) / 2) as i32;
                fill_rounded_rect(&mut img, bx, by, box_size, box_size, 12, [0, 0, 0, 70]);
                fill_rounded_rect(&mut img, bx + 2, by + 2, box_size - 4, box_size - 4, 10, [255, 255, 255, 18]);
                let letter = tile
                    .render
                    .display_name
                    .chars()
                    .find(|c| c.is_ascii_alphanumeric())
                    .unwrap_or('?')
                    .to_ascii_uppercase()
                    .to_string();
                let letter_size = 30.0;
                let lw = painter.width(&letter, letter_size);
                painter.draw(
                    &mut img,
                    bx as f32 + (box_size as f32 - lw) / 2.0,
                    by as f32 + 20.0,
                    letter_size,
                    [255, 255, 255, 150],
                    &letter,
                    true,
                );
            }
        }
        draw_tile_border(&mut img, x as u32, y as u32, top);

        // Top-left season/OG badge.
        if input.show_season_badges {
            if let Some(label) = tile.season_label.as_ref() {
                let label_upper = label.to_ascii_uppercase();
                let badge_size = 10.0;
                let badge_w = painter.width(&label_upper, badge_size) + 12.0;
                fill_rounded_rect(
                    &mut img,
                    x + 6,
                    y + 6,
                    badge_w.ceil() as u32,
                    18,
                    7,
                    [0, 0, 0, 190],
                );
                painter.draw(
                    &mut img,
                    x as f32 + 12.0,
                    y as f32 + 8.0,
                    badge_size,
                    [255, 255, 255, 245],
                    &label_upper,
                    true,
                );
            }
        }

        // Top-right variant count pill.
        if input.show_variant_counts && tile.render.variant_count > 0 {
            let label = format!("+{}", tile.render.variant_count);
            let badge_size = 11.0;
            let badge_w = painter.width(&label, badge_size) + 12.0;
            let bx = x + TILE_SIZE as i32 - 6 - badge_w.ceil() as i32;
            fill_rounded_rect(&mut img, bx, y + 6, badge_w.ceil() as u32, 18, 7, [0, 0, 0, 190]);
            painter.draw(
                &mut img,
                bx as f32 + 6.0,
                y as f32 + 8.0,
                badge_size,
                [255, 255, 255, 245],
                &label,
                true,
            );
        }

        // Bottom 28px dark name bar.
        if input.show_names {
            fill_rect(&mut img, x, y + TILE_SIZE as i32 - 28, TILE_SIZE, 28, [0, 0, 0, 196]);
            let name_upper = tile.render.display_name.to_ascii_uppercase();
            let (fitted, size) = painter.fit_text(&name_upper, 12.5, 7.5, (TILE_SIZE - 12) as f32);
            let text_w = painter.width(&fitted, size);
            painter.draw(
                &mut img,
                x as f32 + (TILE_SIZE as f32 - text_w) / 2.0,
                y as f32 + (TILE_SIZE - 28) as f32 + (28.0 - size) / 2.0 - 1.0,
                size,
                [255, 255, 255, 255],
                &fitted,
                false,
            );
        }
    }

    // ----- Footer (52px) -----
    let footer_top = height as i32 - pad - FOOTER_HEIGHT as i32;
    fill_rect(
        &mut img,
        pad,
        footer_top,
        width.saturating_sub(OUTER_PADDING * 2),
        1,
        [255, 255, 255, 20],
    );
    let footer_text_y = footer_top as f32 + 20.0;
    painter.draw(
        &mut img,
        pad as f32,
        footer_text_y,
        11.0,
        [142, 146, 156, 255],
        &format!("Generated by Project R • {}", input.generated_at),
        false,
    );
    let builtin_emotes = input.counts.get("BuiltInEmotes").copied().unwrap_or(0);
    let summary = if builtin_emotes > 0 {
        format!(
            "Skins: {} | Back Blings: {} | Pickaxes: {} | Emotes: {} | Built-in: {}",
            input.counts.get("AthenaCharacter").copied().unwrap_or(0),
            input.counts.get("AthenaBackpack").copied().unwrap_or(0),
            input.counts.get("AthenaPickaxe").copied().unwrap_or(0),
            input.counts.get("AthenaDance").copied().unwrap_or(0),
            builtin_emotes,
        )
    } else {
        format!(
            "Skins: {} | Back Blings: {} | Pickaxes: {} | Emotes: {}",
            input.counts.get("AthenaCharacter").copied().unwrap_or(0),
            input.counts.get("AthenaBackpack").copied().unwrap_or(0),
            input.counts.get("AthenaPickaxe").copied().unwrap_or(0),
            input.counts.get("AthenaDance").copied().unwrap_or(0),
        )
    };
    let max_summary_width = (width as f32 - pad as f32 * 2.0 - 300.0).max(180.0);
    let (summary_text, summary_size) = painter.fit_text(&summary, 11.0, 7.5, max_summary_width);
    painter.draw_right(
        &mut img,
        (width as f32) - pad as f32,
        footer_top as f32 + 20.0 + (11.0 - summary_size) * 0.5,
        summary_size,
        [142, 146, 156, 255],
        &summary_text,
        false,
    );

    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    img.write_to(&mut cursor, image::ImageFormat::Png)
        .map_err(|e| format!("Failed to encode locker PNG: {e}"))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::build_default_vault;
    use crate::db::VaultStore;
    use project_r_shared::{
        AssetManifestEntry, LockerRenderSort, McpItem, ProgressionMode,
    };
    use serde_json::json;
    use base64::Engine as _;

    fn test_config(dir: &Path) -> ProjectRConfig {
        let mut cfg = ProjectRConfig::default();
        cfg.project.progression_mode = ProgressionMode::Progression;
        cfg.storage.database_dir = dir.display().to_string();
        cfg.storage.database_file = dir.join("offline_vault.redb").display().to_string();
        cfg
    }

    fn add_item(vault: &mut project_r_shared::AccountVault, template_id: &str, variants: Value) {
        vault.profiles.get_mut("athena").unwrap().items.insert(
            uuid::Uuid::new_v4().to_string(),
            McpItem {
                template_id: template_id.to_string(),
                attributes: json!({"item_seen": true, "variants": variants}),
                quantity: 1,
            },
        );
    }

    fn manifest_entry(template_id: &str, name: &str, rarity: &str, series: Option<&str>, chapter: &str, season: &str) -> AssetManifestEntry {
        let bare = template_id.split(':').last().unwrap_or(template_id).to_string();
        AssetManifestEntry {
            template_id: template_id.to_string(),
            bare_id: bare,
            category: "outfits".to_string(),
            name: name.to_string(),
            rarity_backend: rarity.to_string(),
            series_backend: series.map(str::to_string),
            chapter: Some(chapter.to_string()),
            season: Some(season.to_string()),
            gg_id: None,
            source_png_url: None,
            local_png_path: String::new(),
            sha256: String::new(),
            clean_released: true,
            exclusive: false,
            variants: Vec::new(),
            updated_at: chrono::Utc::now(),
        }
    }

    #[test]
    fn grid_dimensions_cover_1_50_and_400_items() {
        let q1 = LockerRenderQuery::default();
        let cols1 = q1.resolved_columns(1);
        assert_eq!(cols1, 8);
        assert_eq!(grid_dimensions(cols1, 1), (1186, 376));

        let cols50 = q1.resolved_columns(50);
        assert_eq!(cols50, 10);
        assert_eq!(canvas_width(cols50), 1470);
        let (w50, h50) = grid_dimensions(cols50, 50);
        assert_eq!(w50, 1470);
        assert!(h50 > 700);

        let cols400 = q1.resolved_columns(400);
        assert_eq!(cols400, 15);
        let (w400, h400) = grid_dimensions(cols400, 400);
        assert_eq!(w400, 2180);
        assert!(h400 > 3500);
    }

    #[test]
    fn rarity_sorting_matches_shared_order() {
        let mut items = vec![
            LockerRenderItem {
                template_id: "AthenaCharacter:cid_common".into(),
                bare_id: "cid_common".into(),
                display_name: "Common".into(),
                category_key: "AthenaCharacter".into(),
                rarity: "EFortRarity::Common".into(),
                series: None,
                chapter: Some(1),
                season: Some(1),
                variant_count: 0,
                exclusive: false,
                builtin_emote: false,
                icon_url: None,
            },
            LockerRenderItem {
                template_id: "AthenaCharacter:cid_legendary".into(),
                bare_id: "cid_legendary".into(),
                display_name: "Legendary".into(),
                category_key: "AthenaCharacter".into(),
                rarity: "EFortRarity::Legendary".into(),
                series: None,
                chapter: Some(1),
                season: Some(1),
                variant_count: 0,
                exclusive: false,
                builtin_emote: false,
                icon_url: None,
            },
            LockerRenderItem {
                template_id: "AthenaCharacter:cid_epic".into(),
                bare_id: "cid_epic".into(),
                display_name: "Epic".into(),
                category_key: "AthenaCharacter".into(),
                rarity: "EFortRarity::Epic".into(),
                series: None,
                chapter: Some(1),
                season: Some(1),
                variant_count: 0,
                exclusive: false,
                builtin_emote: false,
                icon_url: None,
            },
        ];
        items.sort_by(|a, b| compare_locker_items(a, b, LockerRenderSort::RarityDesc));
        let order: Vec<_> = items.iter().map(|i| i.display_name.as_str()).collect();
        assert_eq!(order, vec!["Legendary", "Epic", "Common"]);
    }

    #[tokio::test]
    async fn renders_valid_png_offline_from_native_profile_without_network() {
        let temp_dir = std::env::temp_dir().join(format!("projectr-locker-render-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&temp_dir).unwrap();
        let cfg = test_config(&temp_dir);
        let store = VaultStore::open(&cfg).unwrap();
        let mut vault = build_default_vault("RenderAcct", "RenderTester", ProgressionMode::Progression, 13_500, 3);
        add_item(&mut vault, "AthenaCharacter:CID_028_Athena_Commando_F", json!([]));
        add_item(&mut vault, "AthenaDance:EID_TakeTheL", json!([]));
        store.mutate_account("RenderAcct", |v| {
            *v = vault.clone();
            Ok(())
        }).unwrap();
        let entry = manifest_entry(
            "AthenaCharacter:CID_028_Athena_Commando_F",
            "Renegade Raider",
            "EFortRarity::Legendary",
            Some("OG"),
            "Chapter 1",
            "Season 1",
        );
        store.upsert_asset_manifest(&entry).unwrap();

        let renderer = LockerRenderService::offline(temp_dir.join("icons"));
        let query = LockerRenderQuery {
            category: LockerRenderCategory::Skins,
            ..Default::default()
        };
        let rendered = renderer
            .render_from_vault(&store.get_account("RenderAcct").unwrap(), &store, &cfg, &query)
            .await
            .unwrap();
        assert_eq!(rendered.page, 1);
        assert_eq!(rendered.total_pages, 1);
        assert_eq!(rendered.page_size, MAX_TILES_PER_PAGE as u32);
        let png = rendered.png;
        assert!(is_png_magic(&png));
        let decoded = image::load_from_memory(&png).unwrap();
        assert_eq!(decoded.width(), 1186);
        assert_eq!(decoded.height(), 376);
        // Offline fallback tile: canvas has non-background pixels.
        let rgba = decoded.to_rgba8();
        assert!(rgba.pixels().any(|p| p.0 != [LOCKER_BG[0], LOCKER_BG[1], LOCKER_BG[2], 255]));
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn uses_cached_icon_without_network() {
        let temp_dir = std::env::temp_dir().join(format!("projectr-locker-icon-test-{}", uuid::Uuid::new_v4()));
        let icons_dir = temp_dir.join("icons");
        fs::create_dir_all(&icons_dir).unwrap();
        let cfg = test_config(&temp_dir);
        let store = VaultStore::open(&cfg).unwrap();
        let mut vault = build_default_vault("RenderAcct2", "CacheTester", ProgressionMode::Progression, 13_500, 3);
        add_item(&mut vault, "AthenaCharacter:CID_Icon_Test", json!([]));
        store.mutate_account("RenderAcct2", |v| {
            *v = vault.clone();
            Ok(())
        }).unwrap();
        // 1x1 valid PNG in the required data/cache/icons/<template_id>.png layout.
        let tiny_png = base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3a4QAAAABJRU5ErkJggg==")
            .unwrap();
        fs::write(
            icons_dir.join("AthenaCharacter:CID_Icon_Test.png"),
            &tiny_png,
        )
        .unwrap();
        let renderer = LockerRenderService::offline(&icons_dir);
        let png = renderer
            .render_from_vault(
                &store.get_account("RenderAcct2").unwrap(),
                &store,
                &cfg,
                &LockerRenderQuery::default(),
            )
            .await
            .unwrap()
            .png;
        assert!(is_png_magic(&png));
        let _ = fs::remove_dir_all(&temp_dir);
    }
}
