#include "StwFounderReplication.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

namespace ProjectR::Server {

namespace {
std::string ToLowerAscii(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return s;
}

std::string EscapeJsonStr(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (char c : input) {
        switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default: out += c; break;
        }
    }
    return out;
}

int ParseMajorBuildVersion(const std::string& build_version) {
    size_t idx = 0;
    while (idx < build_version.size() && (build_version[idx] == 'v' || build_version[idx] == 'V')) {
        ++idx;
    }
    int major = 0;
    bool any = false;
    while (idx < build_version.size() && std::isdigit(static_cast<unsigned char>(build_version[idx]))) {
        major = major * 10 + (build_version[idx] - '0');
        any = true;
        ++idx;
    }
    return any ? major : 44;
}
} // namespace

bool IsStwItemCraftBlocked(const std::string& template_id) {
    if (template_id.empty() || template_id.size() > 160) return true;
    const std::string lower = ToLowerAscii(template_id);
    const char* blocked[] = {
        "stw.unobtainable",
        "devonly",
        "dev_only",
        "dev_",
        "testitem",
        "test_item",
        "test_",
        "qa_",
        "prototype",
        "unreleased",
        "tbd",
        "placeholder",
        "t_placeholder",
        "placeholder_item",
        "missing_icon",
        "t_icon_ph",
        "_ph_",
        "do_not_use",
        "cutcontent",
        "unfinished",
        "deprecated",
        "scrapped",
        "removed",
        "encrypted",
        "staging",
        "donotship",
        "do_not_ship",
        "test_god",
        "test god gun",
        "pickaxe_dev",
        "debug_blaster",
        "rainbow_crystal",
        "spectrolite",
        "moonglow",
        "vindertech_mechanical",
        "tier_06",
        "_t06",
        "npc_",
        "boss_",
        "miniboss_",
        "mutant_",
        "ioguard_",
        "husk_",
        "mistmonster_",
    };
    for (const char* tok : blocked) {
        if (lower.find(tok) != std::string::npos) return true;
    }
    return false;
}

StwFounderVfxProfile ResolveStwFounderVfxProfile(const std::string& template_id) {
    StwFounderVfxProfile prof;
    prof.template_id = template_id;
    const std::string lower = ToLowerAscii(template_id);

    if (lower.find("hid_") != std::string::npos || lower.rfind("hero:", 0) == 0) {
        prof.weapon_or_hero_class = "UFortHeroType";
        if (lower.find("founders") != std::string::npos || lower.find("founder") != std::string::npos) {
            prof.is_founder_exclusive = true;
            prof.decal_material_asset = "/Game/Characters/Founders/M_FoundersHeroTrim_Inst";
            prof.muzzle_or_trail_fx_asset = "/Game/Effects/Founders/P_FoundersHeroAura";
            prof.custom_fire_audio_cue = "/Game/Sounds/Founders/SC_FoundersAbility";
        }
        return prof;
    }

    prof.weapon_or_hero_class = "UFortSchematicItemDefinition";
    if (lower.find("nocturno") != std::string::npos ||
        lower.find("assault_auto_founders") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Nocturno_BlackSkullBlue";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/P_Muzzle_Nocturno_Blue";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Nocturno_Fire";
    } else if (lower.find("blazingmasamune") != std::string::npos ||
               lower.find("sword_founders") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Masamune_MoltenEdge";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/NS_Masamune_FireTrail";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Masamune_SwingFire";
    } else if (lower.find("drumroll") != std::string::npos ||
               lower.find("assault_lmg_founders") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Drumroll_ExtendedMag";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/P_Muzzle_Drumroll_Tracer";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Drumroll_HeavyFire";
    } else if (lower.find("deconstructor") != std::string::npos ||
               lower.find("shotgun_founders") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Deconstructor_Steel";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/P_Muzzle_Deconstructor";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Deconstructor_Blast";
    } else if (lower.find("quickshot") != std::string::npos ||
               lower.find("pistol_autoheavy_founders") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Quickshot_GoldTrim";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/P_Muzzle_Quickshot";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Quickshot_Burst";
    } else if (lower.find("revolt") != std::string::npos ||
               lower.find("pistol_semiauto_founders") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Revolt_Tactical";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/NS_Revolt_BulletChain";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Revolt_Snap";
    } else if (lower.find("founders") != std::string::npos || lower.find("founder") != std::string::npos) {
        prof.is_founder_exclusive = true;
        prof.decal_material_asset = "/Game/Weapons/FORT_Founders/Materials/MI_Founders_Default";
        prof.muzzle_or_trail_fx_asset = "/Game/Effects/Fort_Weapons/Founders/P_Muzzle_Founders";
        prof.custom_fire_audio_cue = "/Game/Sounds/Fort_Weapons/Founders/SC_Founders_Fire";
    }

    return prof;
}

StwPickupReplicationState BuildStwPickupReplication(
    const CraftedSchematicRecord& record,
    const std::string& build_version) {
    StwPickupReplicationState state;
    state.template_id = record.template_id;
    state.durability = record.durability;
    const int major = ParseMajorBuildVersion(build_version);
    const bool is_legacy_ue4 = (build_version.find("CL-") != std::string::npos && major <= 1) || major <= 18;
    state.ue_compat_tier = is_legacy_ue4 ? "legacy_ue4" : "modern_ue5";
    state.power_level = (major < 13 && record.power_level > 130) ? 130 : record.power_level;
    state.alterations = record.alterations;
    state.preserved_multi_perk = record.alterations.size() > 1 || record.is_legacy_dual_element || record.is_modded_6x;
    return state;
}

std::string SerializeCampaignCraftCommitJson(
    const std::string& account_id,
    const std::string& zone_name,
    const std::vector<CraftedSchematicRecord>& records) {
    std::ostringstream out;
    out << "{"
        << "\"account_id\":\"" << EscapeJsonStr(account_id) << "\","
        << "\"zone\":\"" << EscapeJsonStr(zone_name) << "\","
        << "\"crafted_schematics\":[";
    bool first = true;
    for (const auto& rec : records) {
        if (IsStwItemCraftBlocked(rec.template_id)) continue;
        if (!first) out << ",";
        first = false;
        out << "{"
            << "\"template_id\":\"" << EscapeJsonStr(rec.template_id) << "\","
            << "\"durability\":" << rec.durability << ","
            << "\"power_level\":" << rec.power_level << ","
            << "\"is_founder_schematic\":" << (rec.is_founder_schematic ? "true" : "false") << ","
            << "\"is_legacy_dual_element\":" << (rec.is_legacy_dual_element ? "true" : "false") << ","
            << "\"is_modded_6x\":" << (rec.is_modded_6x ? "true" : "false") << ","
            << "\"perk_mode\":\"" << EscapeJsonStr(rec.perk_mode) << "\","
            << "\"vfx_profile_key\":\"" << EscapeJsonStr(rec.vfx_profile_key) << "\","
            << "\"alterations\":[";
        for (size_t i = 0; i < rec.alterations.size(); ++i) {
            if (i > 0) out << ",";
            out << "\"" << EscapeJsonStr(rec.alterations[i]) << "\"";
        }
        out << "]}";
    }
    out << "]}";
    return out.str();
}

} // namespace ProjectR::Server
