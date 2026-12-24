#pragma once

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace ProjectR::Gameplay {

struct Vec3 {
    double X = 0.0;
    double Y = 0.0;
    double Z = 0.0;
};

struct WeaponStats {
    const char* weapon_id = "";
    const char* display_name = "";
    const char* rarity = "Rare";
    double damage = 0.0;
    double headshot_multiplier = 1.5;
    double fire_rate_per_sec = 1.0;
    double min_shot_interval_sec = 1.0;
    uint32_t magazine_size = 1;
    double reload_time_sec = 2.0;
    double falloff_start_units = 5000.0;
    double falloff_end_units = 10000.0;
    double min_falloff_multiplier = 0.65;
    bool hitscan = true;
};

struct MapSpawnPoint {
    const char* era_id = "";
    const char* poi_name = "";
    Vec3 position{};
    bool is_warmup = false;
    bool is_stw_objective = false;
};

inline constexpr WeaponStats kWeaponStatsTable[] = {
    // Assault Rifles
    {"WID_Assault_AutoHigh_Athena_SR_Ore_T03", "SCAR (Legendary)", "Legendary", 36.0, 1.5, 5.5, 0.1818, 30, 2.1, 5000.0, 10000.0, 0.66, true},
    {"WID_Assault_AutoHigh_Athena_VR_Ore_T03", "SCAR (Epic)", "Epic", 35.0, 1.5, 5.5, 0.1818, 30, 2.2, 5000.0, 10000.0, 0.66, true},
    {"WID_Assault_Auto_Athena_R_Ore_T03", "Assault Rifle (Rare)", "Rare", 33.0, 1.5, 5.5, 0.1818, 30, 2.2, 5000.0, 10000.0, 0.66, true},
    {"WID_Assault_Heavy_Athena_SR_Ore_T03", "Heavy AR (Legendary)", "Legendary", 41.0, 1.5, 3.75, 0.2667, 25, 2.4, 5200.0, 10500.0, 0.68, true},
    {"WID_Assault_Striker_Athena_SR_Ore_T03", "Striker AR (Legendary)", "Legendary", 27.0, 1.5, 8.2, 0.1220, 25, 2.1, 4800.0, 9500.0, 0.64, false},
    // Shotguns (pellet totals)
    {"WID_Shotgun_Standard_Athena_SR_Ore_T03", "Pump Shotgun (Legendary)", "Legendary", 116.0, 1.75, 0.7, 1.4286, 5, 4.4, 768.0, 2048.0, 0.20, true},
    {"WID_Shotgun_Standard_Athena_VR_Ore_T03", "Pump Shotgun (Epic)", "Epic", 108.0, 1.75, 0.7, 1.4286, 5, 4.6, 768.0, 2048.0, 0.20, true},
    {"WID_Shotgun_SemiAuto_Athena_R_Ore_T03", "Tactical Shotgun (Rare)", "Rare", 82.0, 1.5, 1.5, 0.6667, 8, 5.7, 768.0, 2048.0, 0.22, true},
    {"WID_Shotgun_Gatekeeper_Athena_M_Ore_T03", "Gatekeeper Shotgun (Mythic)", "Mythic", 98.0, 1.5, 1.7, 0.5882, 3, 2.5, 850.0, 2200.0, 0.22, true},
    // SMGs
    {"WID_SMG_Athena_R_Ore_T03", "Submachine Gun (Rare)", "Rare", 19.0, 1.5, 10.0, 0.1000, 30, 2.0, 2000.0, 4500.0, 0.50, true},
    {"WID_SMG_Compact_Athena_SR_Ore_T03", "P90 Compact SMG (Legendary)", "Legendary", 21.0, 1.5, 10.0, 0.1000, 40, 2.7, 2000.0, 4500.0, 0.50, true},
    // Snipers
    {"WID_Sniper_BoltAction_Scope_Athena_SR_Ore_T03", "Bolt-Action Sniper (Legendary)", "Legendary", 116.0, 2.5, 0.33, 3.0303, 1, 2.5, 25000.0, 40000.0, 1.0, false},
    {"WID_Sniper_Heavy_Athena_SR_Ore_T03", "Heavy Sniper (Legendary)", "Legendary", 132.0, 2.5, 0.33, 3.0303, 1, 4.05, 25000.0, 40000.0, 1.0, false},
    // Pistols & Harvesting
    {"WID_Pistol_Standard_Athena_R_Ore_T03", "Pistol (Rare)", "Rare", 25.0, 2.0, 6.75, 0.1481, 16, 1.4, 2800.0, 6000.0, 0.55, true},
    {"WID_Harvest_Pickaxe_Athena_C_T01", "Pickaxe", "Common", 20.0, 1.0, 1.65, 0.6061, 1, 0.0, 300.0, 350.0, 1.0, true},
};

inline constexpr size_t kWeaponStatsCount = sizeof(kWeaponStatsTable) / sizeof(kWeaponStatsTable[0]);

inline std::string ToLowerAscii(std::string s) {
    for (char& ch : s) {
        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return s;
}

inline const WeaponStats* LookupWeaponStats(const std::string& weapon_id) {
    if (weapon_id.empty()) return nullptr;
    const std::string needle = ToLowerAscii(weapon_id);
    for (size_t i = 0; i < kWeaponStatsCount; ++i) {
        if (ToLowerAscii(kWeaponStatsTable[i].weapon_id) == needle) {
            return &kWeaponStatsTable[i];
        }
    }
    // Category fallback for era variants (e.g., WID_Assault_*, WID_Shotgun_*, WID_SMG_*, WID_Sniper_*).
    if (needle.find("shotgun_semiauto") != std::string::npos || needle.find("tac") != std::string::npos) {
        return &kWeaponStatsTable[7];
    }
    if (needle.find("shotgun") != std::string::npos) {
        return &kWeaponStatsTable[5];
    }
    if (needle.find("smg") != std::string::npos || needle.find("submachine") != std::string::npos) {
        return &kWeaponStatsTable[9];
    }
    if (needle.find("sniper") != std::string::npos) {
        return &kWeaponStatsTable[11];
    }
    if (needle.find("pickaxe") != std::string::npos || needle.find("harvest") != std::string::npos) {
        return &kWeaponStatsTable[14];
    }
    if (needle.find("pistol") != std::string::npos) {
        return &kWeaponStatsTable[13];
    }
    if (needle.find("assault") != std::string::npos || needle.find("scar") != std::string::npos) {
        return &kWeaponStatsTable[2];
    }
    return nullptr;
}

inline double MinFireIntervalForWeapon(const std::string& weapon_id, double fallback_interval = 0.095) {
    if (const WeaponStats* ws = LookupWeaponStats(weapon_id)) {
        return ws->min_shot_interval_sec;
    }
    return fallback_interval;
}

inline double ComputeWeaponDamage(const WeaponStats& ws, double distance_units, bool headshot) {
    const double d = std::max(0.0, distance_units);
    double mult = 1.0;
    if (d > ws.falloff_start_units && ws.falloff_end_units > ws.falloff_start_units) {
        const double t = std::clamp(
            (d - ws.falloff_start_units) / (ws.falloff_end_units - ws.falloff_start_units),
            0.0,
            1.0);
        mult = 1.0 - t * (1.0 - ws.min_falloff_multiplier);
    }
    double dmg = ws.damage * mult;
    if (headshot) {
        dmg *= ws.headshot_multiplier;
    }
    return std::max(0.0, dmg);
}

inline constexpr MapSpawnPoint kMapSpawnPoints[] = {
    // Chapter 1 / OG / Alpha
    {"ch1", "Tilted Towers", {-38500.0, -39500.0, 4200.0}, false, false},
    {"ch1", "Pleasant Park", {-75000.0, -68000.0, 3800.0}, false, false},
    {"ch1", "Retail Row", {48500.0, -25000.0, 3600.0}, false, false},
    {"ch1", "Salty Springs", {-10500.0, 12000.0, 3400.0}, false, false},
    {"ch1", "Loot Lake", {-35000.0, -62000.0, 3200.0}, false, false},
    {"ch1", "Spawn Island (Warmup)", {126000.0, -112000.0, 2600.0}, true, false},
    // Chapter 2 (including Ch2 S2 Agency & Ch2 S3 Authority / Fortilla)
    {"ch2", "The Authority", {4000.0, 6500.0, 3600.0}, false, false},
    {"ch2", "The Fortilla", {-68000.0, 64000.0, 2900.0}, false, false},
    {"ch2", "Lazy Lake", {35000.0, 41000.0, 3800.0}, false, false},
    {"ch2", "Pleasant Park", {-62000.0, -54000.0, 3500.0}, false, false},
    {"ch2", "Retail Row", {68000.0, 22000.0, 3600.0}, false, false},
    {"ch2", "Sweaty Sands", {-78000.0, -8000.0, 3100.0}, false, false},
    {"ch2", "Spawn Island (Warmup)", {118000.0, -96000.0, 2600.0}, true, false},
    // Chapter 3 / Chapter 4
    {"ch3_ch4", "Mega City", {24000.0, 32000.0, 4500.0}, false, false},
    {"ch3_ch4", "Tilted Towers", {-18000.0, -12000.0, 3900.0}, false, false},
    {"ch3_ch4", "Sanctuary", {52000.0, -18000.0, 3400.0}, false, false},
    {"ch3_ch4", "Spawn Island (Warmup)", {121000.0, 88000.0, 2600.0}, true, false},
    // Chapter 5
    {"ch5", "Reckless Railways", {32000.0, -14000.0, 4100.0}, false, false},
    {"ch5", "Grand Glacier", {64000.0, -48000.0, 5200.0}, false, false},
    {"ch5", "Snooty Steppes", {-64000.0, 42000.0, 3600.0}, false, false},
    {"ch5", "Lavish Lair", {-12000.0, -58000.0, 4000.0}, false, false},
    {"ch5", "Spawn Island (Warmup)", {-116000.0, -92000.0, 2800.0}, true, false},
    // Chapter 6+
    {"ch6_plus", "Seaport City", {28000.0, 16000.0, 4000.0}, false, false},
    {"ch6_plus", "Warriors Watch", {-42000.0, -26000.0, 4600.0}, false, false},
    {"ch6_plus", "Canyon Crossing", {-58000.0, 38000.0, 3900.0}, false, false},
    {"ch6_plus", "Spawn Island (Warmup)", {114000.0, -108000.0, 2700.0}, true, false},
    // Save the World (Outpost / Defense Objectives)
    {"stw", "Storm Shield Core", {0.0, 0.0, 1200.0}, false, true},
    {"stw", "Amplifier A (North)", {0.0, -8500.0, 1100.0}, false, true},
    {"stw", "Amplifier B (East)", {8500.0, 0.0, 1100.0}, false, true},
    {"stw", "Amplifier C (South)", {0.0, 8500.0, 1100.0}, false, true},
    {"stw", "Amplifier D (West)", {-8500.0, 0.0, 1100.0}, false, true},
};

inline constexpr size_t kMapSpawnPointsCount = sizeof(kMapSpawnPoints) / sizeof(kMapSpawnPoints[0]);

inline std::string NormalizeEraBucket(const std::string& era_id) {
    if (era_id == "ot_alpha" || era_id == "ch1_early" || era_id == "ch1_mid" || era_id == "ch1_late") {
        return "ch1";
    }
    if (era_id == "ch2") return "ch2";
    if (era_id == "ch3_ch4") return "ch3_ch4";
    if (era_id == "ch5") return "ch5";
    return "ch6_plus";
}

inline std::vector<MapSpawnPoint> ResolveMapSpawnPoints(const std::string& era_id, bool is_stw) {
    std::vector<MapSpawnPoint> out;
    const std::string target = is_stw ? "stw" : NormalizeEraBucket(era_id);
    for (size_t i = 0; i < kMapSpawnPointsCount; ++i) {
        if (target == kMapSpawnPoints[i].era_id) {
            out.push_back(kMapSpawnPoints[i]);
        }
    }
    return out;
}

inline MapSpawnPoint PickServerSpawnPoint(
    const std::string& era_id,
    bool is_stw,
    uint32_t slot_index,
    bool warmup) {
    const auto all = ResolveMapSpawnPoints(era_id, is_stw);
    std::vector<MapSpawnPoint> filtered;
    for (const auto& sp : all) {
        if (!is_stw && warmup == sp.is_warmup) {
            filtered.push_back(sp);
        } else if (is_stw && sp.is_stw_objective) {
            filtered.push_back(sp);
        }
    }
    if (filtered.empty()) {
        filtered = all;
    }
    if (filtered.empty()) {
        return {"fallback", "Default Origin", {0.0, 0.0, 1200.0}, warmup, is_stw};
    }
    MapSpawnPoint chosen = filtered[slot_index % filtered.size()];
    // Deterministic radial offset per player slot so multiple players never overlap.
    const double ring = 220.0 * static_cast<double>((slot_index / filtered.size()) + 1);
    const double angle = static_cast<double>(slot_index % 16) * (6.283185307179586 / 16.0);
    chosen.position.X += std::cos(angle) * ring;
    chosen.position.Y += std::sin(angle) * ring;
    return chosen;
}

inline bool IsFiniteWorldPos(const Vec3& p) {
    if (!std::isfinite(p.X) || !std::isfinite(p.Y) || !std::isfinite(p.Z)) {
        return false;
    }
    return std::fabs(p.X) <= 250000.0 && std::fabs(p.Y) <= 250000.0 && p.Z >= -50000.0 && p.Z <= 200000.0;
}

} // namespace ProjectR::Gameplay
