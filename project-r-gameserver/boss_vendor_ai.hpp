#pragma once

#include "gameplay_data.hpp"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <string>
#include <vector>

namespace ProjectR::Ai {

enum class NpcRole : uint8_t {
    Boss,
    Henchman,
    GoldBarVendor,
    HireableFollower
};

enum class BtAction : uint8_t {
    IdleGreet,
    PatrolPoi,
    AlertAndPursue,
    EngageWeapon,
    TakeCoverRetreat,
    EnrageBurst,
    FollowOwner,
    ReviveOwner,
    DropKeycardAndMythic
};

struct ThreatObservation {
    bool has_threat = false;
    std::string threat_id;
    ProjectR::Gameplay::Vec3 threat_pos{};
    double distance_units = 999999.0;
    bool line_of_sight = false;
};

struct NpcBlackboard {
    NpcRole role = NpcRole::Boss;
    std::string npc_id;
    ProjectR::Gameplay::Vec3 anchor_pos{};
    ProjectR::Gameplay::Vec3 current_pos{};
    float health = 500.0f;
    float max_health = 500.0f;
    float shield = 250.0f;
    bool alive = true;
    bool boss_under_attack = false;
    bool hired = false;
    bool owner_dbno = false;
    double owner_distance_units = 999999.0;
    std::string equipped_weapon_id = "WID_Assault_Striker_Athena_SR_Ore_T03";
    double time_since_last_shot = 1.0;
    ThreatObservation threat{};
};

struct BtDecision {
    BtAction action = BtAction::PatrolPoi;
    bool fire_weapon = false;
    double expected_damage = 0.0;
    double target_speed_uu = 0.0;
    bool enraged = false;
    std::vector<std::string> loot_drops;
};

struct VendorOffer {
    std::string offer_id;
    std::string label;
    std::string item_template_id;
    int32_t gold_cost = 100;
    int32_t stock = 1;
};

struct VendorTransactionResult {
    bool ok = false;
    std::string reason;
    int32_t gold_remaining = 0;
    std::string granted_item_id;
};

inline std::vector<std::string> BuildBossLootDropTable(const std::string& era_id) {
    if (era_id == "ot_alpha") {
        return {
            "Keycard_StormShield_Alpha",
            "WID_Assault_AutoHigh_Athena_SR_Ore_T03",
            "WID_Shotgun_Standard_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch1" || era_id == "ch1_early" || era_id == "ch1_mid" || era_id == "ch1_late") {
        return {
            "Keycard_Vault_Standard",
            "WID_Assault_AutoHigh_Athena_SR_Ore_T03",
            "WID_Sniper_BoltAction_Scope_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch2") {
        return {
            "Keycard_Agency_Vault",
            "WID_Assault_AutoHigh_Athena_SR_Ore_T03",
            "MedKit_ChugJug_Mythic"
        };
    }
    if (era_id == "ch3") {
        return {
            "Keycard_Command_Cavern_Vault",
            "WID_Assault_Striker_Athena_SR_Ore_T03",
            "WID_Shotgun_Standard_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch4" || era_id == "ch3_ch4") {
        return {
            "Keycard_MegaCity_Highcard_Vault",
            "WID_Assault_Heavy_Athena_SR_Ore_T03",
            "WID_Shotgun_Standard_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch5") {
        return {
            "Medallion_Society_Vault",
            "WID_Shotgun_Gatekeeper_Athena_M_Ore_T03",
            "WID_Assault_Striker_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch6" || era_id == "ch6_plus") {
        return {
            "Medallion_NightShift_Vault",
            "WID_Shotgun_Gatekeeper_Athena_M_Ore_T03",
            "WID_Assault_AutoHigh_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch7") {
        return {
            "Medallion_Nexus_Ch7",
            "WID_Assault_Striker_Athena_SR_Ore_T03",
            "WID_Sniper_Heavy_Athena_SR_Ore_T03"
        };
    }
    if (era_id == "ch8") {
        return {
            "Medallion_Infinite_Ch8",
            "WID_Shotgun_Gatekeeper_Athena_M_Ore_T03",
            "WID_Assault_AutoHigh_Athena_SR_Ore_T03"
        };
    }
    return {
        "Keycard_Vault_Standard",
        "WID_Assault_AutoHigh_Athena_SR_Ore_T03",
        "WID_Sniper_BoltAction_Scope_Athena_SR_Ore_T03"
    };
}

inline BtDecision EvaluateBossBehaviorTree(const NpcBlackboard& bb, const std::string& era_id) {
    BtDecision out{};
    if (!bb.alive || bb.health <= 0.0f) {
        out.action = BtAction::DropKeycardAndMythic;
        out.loot_drops = BuildBossLootDropTable(era_id);
        return out;
    }

    const float hp_ratio = bb.max_health > 0.0f ? (bb.health / bb.max_health) : 0.0f;
    const bool enraged = hp_ratio <= 0.25f;
    out.enraged = enraged;

    // Selector 1: Enraged burst when critically low HP and threat visible
    if (enraged && bb.threat.has_threat && bb.threat.line_of_sight && bb.threat.distance_units <= 6500.0) {
        out.action = BtAction::EnrageBurst;
        const auto* ws = ProjectR::Gameplay::LookupWeaponStats(bb.equipped_weapon_id);
        const double min_interval = ws ? ws->min_shot_interval_sec * 0.75 : 0.14;
        out.fire_weapon = bb.time_since_last_shot >= min_interval;
        out.expected_damage = (ws && out.fire_weapon)
                                  ? ProjectR::Gameplay::ComputeWeaponDamage(*ws, bb.threat.distance_units, false) * 1.15
                                  : 0.0;
        out.target_speed_uu = 480.0;
        return out;
    }

    // Selector 2: Tactical retreat/cover when low HP without shield
    if (hp_ratio <= 0.30f && bb.shield <= 0.0f && bb.threat.has_threat) {
        out.action = BtAction::TakeCoverRetreat;
        out.target_speed_uu = 430.0;
        return out;
    }

    // Selector 3: Engage threat using real weapon stats & sight cone
    if (bb.threat.has_threat && bb.threat.line_of_sight && bb.threat.distance_units <= 6000.0) {
        out.action = BtAction::EngageWeapon;
        const auto* ws = ProjectR::Gameplay::LookupWeaponStats(bb.equipped_weapon_id);
        const double min_interval = ws ? ws->min_shot_interval_sec : 0.18;
        out.fire_weapon = bb.time_since_last_shot >= min_interval;
        out.expected_damage = (ws && out.fire_weapon)
                                  ? ProjectR::Gameplay::ComputeWeaponDamage(*ws, bb.threat.distance_units, false)
                                  : 0.0;
        out.target_speed_uu = 340.0;
        return out;
    }

    // Selector 4: Pursue last known threat within tether radius
    if (bb.threat.has_threat && bb.threat.distance_units <= 8500.0) {
        out.action = BtAction::AlertAndPursue;
        out.target_speed_uu = 390.0;
        return out;
    }

    // Default: Patrol anchor POI
    out.action = BtAction::PatrolPoi;
    out.target_speed_uu = 210.0;
    return out;
}

inline BtDecision EvaluateHenchmanBehaviorTree(const NpcBlackboard& bb) {
    BtDecision out{};
    if (!bb.alive || bb.health <= 0.0f) {
        out.action = BtAction::IdleGreet;
        return out;
    }
    if ((bb.boss_under_attack || bb.threat.has_threat) && bb.threat.distance_units <= 4500.0) {
        if (bb.threat.line_of_sight) {
            out.action = BtAction::EngageWeapon;
            const auto* ws = ProjectR::Gameplay::LookupWeaponStats(bb.equipped_weapon_id);
            const double min_interval = ws ? ws->min_shot_interval_sec * 1.15 : 0.22;
            out.fire_weapon = bb.time_since_last_shot >= min_interval;
            out.expected_damage = (ws && out.fire_weapon)
                                      ? ProjectR::Gameplay::ComputeWeaponDamage(*ws, bb.threat.distance_units, false) * 0.85
                                      : 0.0;
            out.target_speed_uu = 320.0;
            return out;
        }
        out.action = BtAction::AlertAndPursue;
        out.target_speed_uu = 370.0;
        return out;
    }
    out.action = BtAction::PatrolPoi;
    out.target_speed_uu = 200.0;
    return out;
}

inline BtDecision EvaluateFollowerBehaviorTree(const NpcBlackboard& bb) {
    BtDecision out{};
    if (!bb.alive) {
        out.action = BtAction::IdleGreet;
        return out;
    }
    if (!bb.hired) {
        out.action = BtAction::IdleGreet;
        return out;
    }
    if (bb.owner_dbno) {
        out.action = BtAction::ReviveOwner;
        out.target_speed_uu = 460.0;
        return out;
    }
    if (bb.threat.has_threat && bb.threat.line_of_sight && bb.threat.distance_units <= 4000.0) {
        out.action = BtAction::EngageWeapon;
        const auto* ws = ProjectR::Gameplay::LookupWeaponStats(bb.equipped_weapon_id);
        out.fire_weapon = ws ? (bb.time_since_last_shot >= ws->min_shot_interval_sec) : false;
        out.expected_damage = (ws && out.fire_weapon)
                                  ? ProjectR::Gameplay::ComputeWeaponDamage(*ws, bb.threat.distance_units, false) * 0.75
                                  : 0.0;
        out.target_speed_uu = 340.0;
        return out;
    }
    if (bb.owner_distance_units > 600.0) {
        out.action = BtAction::FollowOwner;
        out.target_speed_uu = 420.0;
        return out;
    }
    out.action = BtAction::IdleGreet;
    return out;
}

inline BtDecision EvaluateNpcBehaviorTree(const NpcBlackboard& bb, const std::string& era_id) {
    switch (bb.role) {
        case NpcRole::Boss:
            return EvaluateBossBehaviorTree(bb, era_id);
        case NpcRole::Henchman:
            return EvaluateHenchmanBehaviorTree(bb);
        case NpcRole::HireableFollower:
            return EvaluateFollowerBehaviorTree(bb);
        case NpcRole::GoldBarVendor:
        default: {
            BtDecision d{};
            d.action = BtAction::IdleGreet;
            return d;
        }
    }
}

inline std::vector<VendorOffer> DefaultVendorOffers() {
    return {
        {"offer_scar", "Upgrade / Buy Legendary SCAR", "WID_Assault_AutoHigh_Athena_SR_Ore_T03", 250, 2},
        {"offer_pump", "Buy Epic Pump Shotgun", "WID_Shotgun_Standard_Athena_VR_Ore_T03", 200, 2},
        {"offer_hire", "Hire Specialist Follower", "Service_HireFollower_Specialist", 250, 1},
        {"offer_rift", "Activate Rift-To-Go", "Service_RiftTeleport", 150, 3},
        {"offer_heal", "Restore Full Shield & HP", "Service_HealAndShield", 100, 5},
    };
}

inline VendorTransactionResult ExecuteVendorTransaction(
    int32_t player_gold_bars,
    const std::string& offer_id,
    std::vector<VendorOffer>& inventory) {
    VendorTransactionResult res{};
    res.gold_remaining = std::max(0, player_gold_bars);

    for (auto& offer : inventory) {
        if (offer.offer_id != offer_id) continue;
        if (offer.stock <= 0) {
            res.reason = "out_of_stock";
            return res;
        }
        if (offer.gold_cost < 0 || player_gold_bars < offer.gold_cost) {
            res.reason = "insufficient_gold";
            return res;
        }
        offer.stock -= 1;
        res.ok = true;
        res.reason = "purchased";
        res.gold_remaining = player_gold_bars - offer.gold_cost;
        res.granted_item_id = offer.item_template_id;
        return res;
    }

    res.reason = "offer_not_found";
    return res;
}

} // namespace ProjectR::Ai
