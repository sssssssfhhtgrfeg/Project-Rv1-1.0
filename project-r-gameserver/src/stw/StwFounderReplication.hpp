#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace ProjectR::Server {

struct StwFounderVfxProfile {
    std::string template_id;
    std::string weapon_or_hero_class; // UFortSchematicItemDefinition | UFortHeroType
    std::string decal_material_asset;
    std::string muzzle_or_trail_fx_asset;
    std::string custom_fire_audio_cue;
    bool is_founder_exclusive = false;
};

struct CraftedSchematicRecord {
    std::string template_id;
    uint32_t durability = 100;
    uint32_t power_level = 130;
    bool is_founder_schematic = false;
    std::string vfx_profile_key;
    std::vector<std::string> alterations;
    bool is_legacy_dual_element = false;
    bool is_modded_6x = false;
    std::string perk_mode = "standard_godroll";
};

struct StwPickupReplicationState {
    std::string template_id;
    uint32_t durability = 100;
    uint32_t power_level = 130;
    std::vector<std::string> alterations;
    bool preserved_multi_perk = false;
    std::string ue_compat_tier; // "legacy_ue4" | "modern_ue5"
};

bool IsStwItemCraftBlocked(const std::string& template_id);
StwFounderVfxProfile ResolveStwFounderVfxProfile(const std::string& template_id);
StwPickupReplicationState BuildStwPickupReplication(
    const CraftedSchematicRecord& record,
    const std::string& build_version);
std::string SerializeCampaignCraftCommitJson(
    const std::string& account_id,
    const std::string& zone_name,
    const std::vector<CraftedSchematicRecord>& records);

} // namespace ProjectR::Server
