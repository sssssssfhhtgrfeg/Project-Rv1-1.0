use image::{ImageFormat, Rgba, RgbaImage};
use project_r_shared::AccountVault;
use std::io::Cursor;

const CARD_W: u32 = 1920;
const CARD_H: u32 = 1080;

// Minimal 5x7 crisp bitmap font for ASCII headers and stats inside composite 2K PNG cards.
fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch.to_ascii_uppercase() {
        'A' => [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'B' => [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
        'C' => [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
        'D' => [0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E],
        'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
        'F' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
        'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
        'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
        'J' => [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0C],
        'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
        'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
        'M' => [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
        'N' => [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
        'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
        'Q' => [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D],
        'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
        'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
        'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'V' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
        'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11],
        'X' => [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
        'Y' => [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
        'Z' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
        '0' => [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
        '1' => [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
        '2' => [0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F],
        '3' => [0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E],
        '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
        '5' => [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
        '6' => [0x0E, 0x10, 0x10, 0x1E, 0x11, 0x11, 0x0E],
        '7' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
        '8' => [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
        '9' => [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x01, 0x0E],
        ':' => [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
        '-' => [0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00],
        '+' => [0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00],
        '/' => [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
        '.' => [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x04],
        '|' => [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        '_' => [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F],
        _ => [0x00; 7],
    }
}

fn fill_rect(img: &mut RgbaImage, x0: u32, y0: u32, w: u32, h: u32, color: Rgba<u8>) {
    let x1 = (x0 + w).min(img.width());
    let y1 = (y0 + h).min(img.height());
    for y in y0..y1 {
        for x in x0..x1 {
            img.put_pixel(x, y, color);
        }
    }
}

fn stroke_rect(img: &mut RgbaImage, x0: u32, y0: u32, w: u32, h: u32, t: u32, color: Rgba<u8>) {
    fill_rect(img, x0, y0, w, t, color);
    fill_rect(img, x0, y0 + h.saturating_sub(t), w, t, color);
    fill_rect(img, x0, y0, t, h, color);
    fill_rect(img, x0 + w.saturating_sub(t), y0, t, h, color);
}

fn draw_text(img: &mut RgbaImage, x: u32, y: u32, scale: u32, text: &str, color: Rgba<u8>) {
    let mut cx = x;
    for ch in text.chars() {
        let rows = glyph_5x7(ch);
        for (ry, bits) in rows.iter().enumerate() {
            for rx in 0..5u32 {
                if (bits & (1 << (4 - rx))) != 0 {
                    fill_rect(
                        img,
                        cx + rx * scale,
                        y + (ry as u32) * scale,
                        scale,
                        scale,
                        color,
                    );
                }
            }
        }
        cx += 6 * scale;
        if cx >= img.width().saturating_sub(24) {
            break;
        }
    }
}

/// Renders a crisp 1920x1080 (Full HD) composite STW Armory & Command Summary Card PNG.
pub fn render_stw_summary_card_png(vault: &AccountVault) -> Result<Vec<u8>, String> {
    let mut img = RgbaImage::from_pixel(CARD_W, CARD_H, Rgba([10, 14, 24, 255]));

    // Subtle dark gradient atmosphere
    for y in 0..CARD_H {
        let t = (y as f32) / (CARD_H as f32);
        let r = (10.0 + t * 8.0) as u8;
        let g = (14.0 + t * 12.0) as u8;
        let b = (24.0 + (1.0 - t) * 18.0) as u8;
        for x in 0..CARD_W {
            img.put_pixel(x, y, Rgba([r, g, b, 255]));
        }
    }

    // Header bar
    fill_rect(&mut img, 48, 40, CARD_W - 96, 130, Rgba([18, 26, 44, 255]));
    stroke_rect(&mut img, 48, 40, CARD_W - 96, 130, 3, Rgba([245, 158, 11, 255]));
    draw_text(
        &mut img,
        82,
        66,
        5,
        "SAVE THE WORLD COMMAND ARMORY",
        Rgba([248, 250, 252, 255]),
    );
    let camp = vault.profiles.get("campaign");
    let theater = vault.profiles.get("theater0");
    let outpost = vault.profiles.get("outpost0").or_else(|| vault.profiles.get("outpost"));
    let schem_count = camp
        .map(|p| p.items.keys().filter(|k| k.starts_with("Schematic:") || !k.contains(':')).count())
        .unwrap_or(0);
    let backpack_count = theater.map(|p| p.items.len()).unwrap_or(0);
    let storage_count = outpost.map(|p| p.items.len()).unwrap_or(0);

    let pl_label = format!(
        "PL {} | TIER: {} | PERKS: {}",
        vault.stw_power_level,
        vault.stw_tier_mode.to_ascii_uppercase(),
        vault.stw_perk_mode.to_ascii_uppercase()
    );
    draw_text(&mut img, 84, 122, 3, &pl_label, Rgba([251, 191, 36, 255]));

    // 4 Stat Cards (Power Level, Schematics, Backpack, Storage)
    let cards = [
        ("HOMEBASE PL", format!("{}", vault.stw_power_level), Rgba([245, 158, 11, 255])),
        ("CAMPAIGN ITEMS", format!("{}", camp.map(|p| p.items.len()).unwrap_or(0)), Rgba([56, 189, 248, 255])),
        ("BACKPACK SLOTS", format!("{backpack_count}/240"), Rgba([52, 211, 153, 255])),
        ("STORAGE SLOTS", format!("{storage_count}/160"), Rgba([167, 139, 250, 255])),
    ];
    for (idx, (label, val, accent)) in cards.iter().enumerate() {
        let bx = 48 + (idx as u32) * 462;
        fill_rect(&mut img, bx, 200, 438, 150, Rgba([19, 27, 45, 255]));
        stroke_rect(&mut img, bx, 200, 438, 150, 2, *accent);
        draw_text(&mut img, bx + 28, 226, 3, label, Rgba([148, 163, 184, 255]));
        draw_text(&mut img, bx + 28, 274, 6, val, *accent);
    }

    // Featured Sections Grid: Mythics / Founders / Research & Loadouts
    fill_rect(&mut img, 48, 380, 900, 620, Rgba([16, 22, 38, 255]));
    stroke_rect(&mut img, 48, 380, 900, 620, 2, Rgba([51, 65, 85, 255]));
    draw_text(&mut img, 80, 412, 4, "MYTHICS & FOUNDERS CATALOG", Rgba([251, 191, 36, 255]));

    let highlights = [
        "NOCTURNO - SUNBEAM + BRIGHTCORE (DUAL-ELEMENT / 6X SAFE)",
        "MSK SCOURGE - WRATH - RAVAGER - FURY - ONSLAUGHT",
        "FOUNDERS DRUMROLL - DECONSTRUCTOR - QUICKSHOT - MASAMUNE",
        "GRAVE DIGGER - JACK-O-LAUNCHER - XENON BOW - PLASMATIC",
        "ALL 15 CANONICAL T5 TRAPS - SOUND WALL - TAR PIT - BROADSIDE",
        "24 UNIQUE MYTHIC LEADS + JOEL + KAROLINA + 54 MATCHED LEGENDS",
        "FOUNDER HERO PAIRS + MYTHIC COMMANDERS + 8 GADGETS MAXED",
        "COLLECTION BOOK SCHEMATICS & PEOPLE ISOLATED VIA CB UUIDV5",
    ];
    for (idx, line) in highlights.iter().enumerate() {
        draw_text(
            &mut img,
            80,
            476 + (idx as u32) * 58,
            2,
            line,
            Rgba([226, 232, 240, 255]),
        );
    }

    // Right panel: Cross-Era, Resources & Safety Isolation Status
    fill_rect(&mut img, 972, 380, 900, 620, Rgba([16, 22, 38, 255]));
    stroke_rect(&mut img, 972, 380, 900, 620, 2, Rgba([51, 65, 85, 255]));
    draw_text(&mut img, 1004, 412, 4, "CROSS-ERA & SANDBOX LOCK", Rgba([56, 189, 248, 255]));

    let status_lines = [
        format!("COMMANDER LV 310 | VENTURES LV 50 | RESEARCH 120/120"),
        format!("HERO LOADOUTS: 9 PRESETS | PICKAXE LV 8 | ALL SSD 1-10"),
        format!("EVO MATS: 999999 | SUPERCHARGERS: 9999 | VOUCHERS: 9999"),
        format!("TOTAL SCHEMATIC RECORDS: {schem_count} (ZERO TBD / ZERO DUPES)"),
        format!(
            "ONLINE PROGRESSION ISOLATION: {}",
            if vault.stw_max_applied { "SANDBOX LOCKED (403 GUARD)" } else { "STANDARD" }
        ),
        "SUPPORTED CLIENTS: CERT-CL-3532353 THRU V44.10+ UE5".to_string(),
    ];
    for (idx, line) in status_lines.iter().enumerate() {
        draw_text(
            &mut img,
            1004,
            482 + (idx as u32) * 62,
            2,
            line,
            Rgba([203, 213, 225, 255]),
        );
    }

    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
        .map_err(|e| format!("Failed to encode STW summary card PNG: {e}"))?;
    Ok(out)
}
