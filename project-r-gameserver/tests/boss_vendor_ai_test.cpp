#include "boss_vendor_ai.hpp"

#include <cassert>
#include <cmath>
#include <iostream>
#include <vector>

using namespace ProjectR::Ai;

static bool HasItem(const std::vector<std::string>& items, const std::string& target) {
    for (const auto& item : items) {
        if (item == target) return true;
    }
    return false;
}

int main() {
    // 1. Boss BT: Patrol -> Engage -> Retreat -> Enrage -> DropKeycardAndMythic
    {
        NpcBlackboard bb{};
        bb.role = NpcRole::Boss;
        bb.npc_id = "boss_midas";
        bb.max_health = 500.0f;
        bb.health = 500.0f;
        bb.shield = 250.0f;
        bb.alive = true;
        bb.equipped_weapon_id = "WID_Assault_AutoHigh_Athena_SR_Ore_T03";
        bb.time_since_last_shot = 1.0;

        auto d_patrol = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_patrol.action == BtAction::PatrolPoi);
        assert(!d_patrol.fire_weapon);
        assert(d_patrol.target_speed_uu > 0.0);

        // Threat out of LoS -> pursue
        bb.threat.has_threat = true;
        bb.threat.threat_id = "player_1";
        bb.threat.distance_units = 2500.0;
        bb.threat.line_of_sight = false;
        auto d_pursue = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_pursue.action == BtAction::AlertAndPursue);
        assert(!d_pursue.fire_weapon);

        // Threat in LoS -> engage using real weapon stats
        bb.threat.line_of_sight = true;
        auto d_engage = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_engage.action == BtAction::EngageWeapon);
        assert(d_engage.fire_weapon);
        assert(d_engage.expected_damage > 0.0);
        assert(!d_engage.enraged);

        // Fire-rate gate blocks rapid double-shot
        bb.time_since_last_shot = 0.01;
        auto d_cooldown = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_cooldown.action == BtAction::EngageWeapon);
        assert(!d_cooldown.fire_weapon);
        assert(d_cooldown.expected_damage == 0.0);

        // Low HP (30%), no shield, no LoS -> tactical retreat
        bb.time_since_last_shot = 1.0;
        bb.health = 150.0f;
        bb.shield = 0.0f;
        bb.threat.line_of_sight = false;
        auto d_retreat = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_retreat.action == BtAction::TakeCoverRetreat);
        assert(d_retreat.target_speed_uu > d_patrol.target_speed_uu);

        // Critically low HP (<= 25%) with LoS -> enraged burst (boosted damage)
        bb.health = 100.0f;
        bb.threat.line_of_sight = true;
        auto d_enrage = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_enrage.action == BtAction::EnrageBurst);
        assert(d_enrage.enraged);
        assert(d_enrage.fire_weapon);
        assert(d_enrage.expected_damage > d_engage.expected_damage);

        // Eliminated boss drops era-specific keycards/medallions & mythics
        bb.health = 0.0f;
        bb.alive = false;
        auto d_drop_ot = EvaluateNpcBehaviorTree(bb, "ot_alpha");
        assert(d_drop_ot.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ot.loot_drops, "Keycard_StormShield_Alpha"));

        auto d_drop_ch1 = EvaluateNpcBehaviorTree(bb, "ch1");
        assert(d_drop_ch1.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch1.loot_drops, "Keycard_Vault_Standard"));

        auto d_drop_ch2 = EvaluateNpcBehaviorTree(bb, "ch2");
        assert(d_drop_ch2.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch2.loot_drops, "Keycard_Agency_Vault"));

        auto d_drop_ch3 = EvaluateNpcBehaviorTree(bb, "ch3");
        assert(d_drop_ch3.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch3.loot_drops, "Keycard_Command_Cavern_Vault"));

        auto d_drop_ch4 = EvaluateNpcBehaviorTree(bb, "ch4");
        assert(d_drop_ch4.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch4.loot_drops, "Keycard_MegaCity_Highcard_Vault"));

        auto d_drop_ch5 = EvaluateNpcBehaviorTree(bb, "ch5");
        assert(d_drop_ch5.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch5.loot_drops, "Medallion_Society_Vault"));

        auto d_drop_ch6 = EvaluateNpcBehaviorTree(bb, "ch6");
        assert(d_drop_ch6.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch6.loot_drops, "Medallion_NightShift_Vault"));

        auto d_drop_ch7 = EvaluateNpcBehaviorTree(bb, "ch7");
        assert(d_drop_ch7.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch7.loot_drops, "Medallion_Nexus_Ch7"));

        auto d_drop_ch8 = EvaluateNpcBehaviorTree(bb, "ch8");
        assert(d_drop_ch8.action == BtAction::DropKeycardAndMythic);
        assert(HasItem(d_drop_ch8.loot_drops, "Medallion_Infinite_Ch8"));
    }

    // 2. Henchman BT: alert on boss_under_attack and engage with LoS
    {
        NpcBlackboard hb{};
        hb.role = NpcRole::Henchman;
        hb.npc_id = "hench_01";
        hb.alive = true;
        hb.health = 200.0f;
        hb.max_health = 200.0f;
        hb.time_since_last_shot = 1.0;

        auto d_idle = EvaluateNpcBehaviorTree(hb, "ch2");
        assert(d_idle.action == BtAction::PatrolPoi);

        hb.boss_under_attack = true;
        hb.threat.has_threat = true;
        hb.threat.distance_units = 2000.0;
        hb.threat.line_of_sight = false;
        auto d_alert = EvaluateNpcBehaviorTree(hb, "ch2");
        assert(d_alert.action == BtAction::AlertAndPursue);

        hb.threat.line_of_sight = true;
        auto d_fight = EvaluateNpcBehaviorTree(hb, "ch2");
        assert(d_fight.action == BtAction::EngageWeapon);
        assert(d_fight.fire_weapon);
        assert(d_fight.expected_damage > 0.0);
    }

    // 3. Follower BT: Idle -> FollowOwner -> ReviveOwner
    {
        NpcBlackboard fb{};
        fb.role = NpcRole::HireableFollower;
        fb.npc_id = "follower_01";
        fb.alive = true;
        fb.hired = false;
        fb.owner_distance_units = 1500.0;

        auto d_unhired = EvaluateNpcBehaviorTree(fb, "ch5");
        assert(d_unhired.action == BtAction::IdleGreet);

        fb.hired = true;
        auto d_follow = EvaluateNpcBehaviorTree(fb, "ch5");
        assert(d_follow.action == BtAction::FollowOwner);

        fb.owner_dbno = true;
        auto d_revive = EvaluateNpcBehaviorTree(fb, "ch5");
        assert(d_revive.action == BtAction::ReviveOwner);

        // Close and healthy owner with LoS threat -> engage
        fb.owner_dbno = false;
        fb.owner_distance_units = 200.0;
        fb.threat.has_threat = true;
        fb.threat.line_of_sight = true;
        fb.threat.distance_units = 1500.0;
        fb.time_since_last_shot = 1.0;
        auto d_assist = EvaluateNpcBehaviorTree(fb, "ch5");
        assert(d_assist.action == BtAction::EngageWeapon);
        assert(d_assist.fire_weapon);
    }

    // 4. Gold-Bar Vendor transactions: insufficient_gold, valid purchase, out_of_stock, offer_not_found
    {
        auto inv = DefaultVendorOffers();
        assert(!inv.empty());

        auto r_missing = ExecuteVendorTransaction(500, "offer_does_not_exist", inv);
        assert(!r_missing.ok);
        assert(r_missing.reason == "offer_not_found");
        assert(r_missing.gold_remaining == 500);

        auto r_broke = ExecuteVendorTransaction(100, "offer_hire", inv);
        assert(!r_broke.ok);
        assert(r_broke.reason == "insufficient_gold");
        assert(r_broke.gold_remaining == 100);

        auto r_ok = ExecuteVendorTransaction(400, "offer_hire", inv);
        assert(r_ok.ok);
        assert(r_ok.reason == "purchased");
        assert(r_ok.gold_remaining == 150);
        assert(r_ok.granted_item_id == "Service_HireFollower_Specialist");

        auto r_oos = ExecuteVendorTransaction(400, "offer_hire", inv);
        assert(!r_oos.ok);
        assert(r_oos.reason == "out_of_stock");
        assert(r_oos.gold_remaining == 400);
    }

    std::cout << "boss_vendor_ai_test: PASS (all BT and vendor assertions succeeded)\n";
    return 0;
}
