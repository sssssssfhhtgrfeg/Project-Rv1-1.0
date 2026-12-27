#include "src/stw/StwFounderReplication.hpp"

#include <cassert>
#include <iostream>
#include <vector>

int main() {
    using namespace ProjectR::Server;

    // 1. Nocturno black/blue/skull decal & custom fire audio
    auto nocturno = ResolveStwFounderVfxProfile("Schematic:SID_Assault_Auto_Founders_SR_Ore_T05");
    assert(nocturno.is_founder_exclusive);
    assert(nocturno.weapon_or_hero_class == "UFortSchematicItemDefinition");
    assert(nocturno.decal_material_asset.find("Nocturno_BlackSkullBlue") != std::string::npos);
    assert(nocturno.custom_fire_audio_cue.find("Nocturno_Fire") != std::string::npos);

    // 2. Blazing Masamune fire trail
    auto masamune = ResolveStwFounderVfxProfile("Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05");
    assert(masamune.is_founder_exclusive);
    assert(masamune.muzzle_or_trail_fx_asset.find("Masamune_FireTrail") != std::string::npos);

    // 3. Drumroll custom mag & sound
    auto drumroll = ResolveStwFounderVfxProfile("Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05");
    assert(drumroll.is_founder_exclusive);
    assert(drumroll.decal_material_asset.find("ExtendedMag") != std::string::npos);
    assert(drumroll.custom_fire_audio_cue.find("Drumroll") != std::string::npos);

    // 4. Founder UFortHeroType replication
    auto knox = ResolveStwFounderVfxProfile("Hero:HID_Constructor_012_Founders_M_SR_T05");
    assert(knox.is_founder_exclusive);
    assert(knox.weapon_or_hero_class == "UFortHeroType");

    // 5. DevOnly / TestItem / STW.Unobtainable / PH placeholder blocked from crafting & commit
    assert(IsStwItemCraftBlocked("Schematic:SID_DevOnly_Laser"));
    assert(IsStwItemCraftBlocked("Schematic:SID_Prototype_Weapon"));
    assert(IsStwItemCraftBlocked("Hero:HID_STW.Unobtainable_Hero"));
    assert(IsStwItemCraftBlocked("Weapon:WID_T_Placeholder_Item"));
    assert(IsStwItemCraftBlocked("Weapon:WID_Test_PH_Gun"));
    assert(!IsStwItemCraftBlocked("Schematic:SID_Assault_Auto_Founders_SR_Ore_T05"));

    std::vector<CraftedSchematicRecord> records = {
        {
            "Schematic:SID_Assault_Auto_Founders_SR_Ore_T05",
            100,
            144,
            true,
            nocturno.decal_material_asset,
            {
                "Alteration:AID_Att_Element_Fire_T05",
                "Alteration:AID_Att_Element_Energy_T05",
                "Alteration:AID_Att_CriticalDamage_T05",
                "Alteration:AID_Att_CriticalDamage_T05",
                "Alteration:AID_Att_CriticalDamage_T05",
                "Alteration:AID_Att_Conditional_Affliction_T05",
            },
            true,
            false,
            "legacy_double_element",
        },
        {"Schematic:SID_DevOnly_BlockedWeapon", 100, 999, false, "", {}, false, false, "standard_godroll"}
    };
    const std::string payload = SerializeCampaignCraftCommitJson("ProjectR_OfflineUser", "TwinePeaks", records);
    assert(payload.find("SID_Assault_Auto_Founders_SR_Ore_T05") != std::string::npos);
    assert(payload.find("DevOnly") == std::string::npos);
    assert(payload.find("is_legacy_dual_element\":true") != std::string::npos);
    assert(payload.find("AID_Att_Element_Fire_T05") != std::string::npos);
    assert(payload.find("AID_Att_Element_Energy_T05") != std::string::npos);

    // 6. Legacy UE4 clamps PL 144 -> 130 while preserving alterations; Modern UE5 keeps PL 144
    auto legacy_pickup = BuildStwPickupReplication(records[0], "10.40");
    assert(legacy_pickup.ue_compat_tier == "legacy_ue4");
    assert(legacy_pickup.power_level == 130);
    assert(legacy_pickup.preserved_multi_perk);
    assert(legacy_pickup.alterations.size() == 6);

    auto modern_pickup = BuildStwPickupReplication(records[0], "44.10");
    assert(modern_pickup.ue_compat_tier == "modern_ue5");
    assert(modern_pickup.power_level == 144);
    assert(modern_pickup.preserved_multi_perk);

    std::cout << "[OK] stw_founder_runtime_test passed all assertions\n";
    return 0;
}
