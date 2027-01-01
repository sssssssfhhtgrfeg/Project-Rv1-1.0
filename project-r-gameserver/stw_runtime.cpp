#include "ue5_reflection.hpp"
#include "src/stw/StwFounderReplication.hpp"
#include <algorithm>
#include <atomic>
#include <mutex>
#include <sstream>
#include <vector>

namespace ProjectR::Server {

namespace {
struct CraftedItem {
    std::string template_id;
    uint32_t durability = 100;
    uint32_t power_level = 130;
    bool is_founder = false;
    std::string vfx_profile;
};

std::mutex g_stw_mtx;
std::atomic<bool> g_stw_active{false};
std::atomic<int> g_mission_type{static_cast<int>(StwMissionType::None)};
std::atomic<int> g_msk_phase{static_cast<int>(MskPhase::Inactive)};
std::atomic<uint32_t> g_wave{0};
std::atomic<uint32_t> g_power_level{140};
std::atomic<uint32_t> g_bluglo{0};
std::atomic<double> g_objective_timer{240.0};
std::atomic<double> g_objective_hp{100.0};
std::atomic<double> g_wave_spawn_accum{0.0};
std::atomic<double> g_survivor_spawn_accum{0.0};
std::atomic<double> g_loot_spawn_accum{0.0};

std::string g_zone_name = "TwinePeaks";
uint32_t g_structures_built = 0;
std::vector<CraftedItem> g_placed_traps;
std::vector<CraftedItem> g_crafted_weapons;
std::vector<std::string> g_active_pylons;
std::vector<std::string> g_active_gadgets;
std::vector<StwSurvivor> g_survivors;
std::vector<StwLootPickup> g_loot_pickups;
uint32_t g_next_survivor_id = 1;
uint32_t g_next_pickup_id = 1;
uint32_t g_survivors_rescued_total = 0;
uint32_t g_loot_collected_total = 0;

StwMissionType ClassifyStwMission(const std::string& playlist_id) {
    if (playlist_id.find("StormKing") != std::string::npos || playlist_id.find("MSK") != std::string::npos) {
        return StwMissionType::MythicStormKing;
    }
    if (playlist_id.find("Endurance") != std::string::npos) return StwMissionType::Endurance;
    if (playlist_id.find("Outpost") != std::string::npos || playlist_id.find("SSD") != std::string::npos) {
        return StwMissionType::StormShieldDefense;
    }
    if (playlist_id.find("Ventures") != std::string::npos) return StwMissionType::Ventures;
    if (playlist_id.find("Dungeon") != std::string::npos) return StwMissionType::Dungeons;
    if (playlist_id.find("RetrieveTheData") != std::string::npos || playlist_id.find("RTD") != std::string::npos) {
        return StwMissionType::RetrieveTheData;
    }
    if (playlist_id.find("RideTheLightning") != std::string::npos || playlist_id.find("RTL") != std::string::npos) {
        return StwMissionType::RideTheLightning;
    }
    if (playlist_id.find("DeliverTheBomb") != std::string::npos || playlist_id.find("DTB") != std::string::npos) {
        return StwMissionType::DeliverTheBomb;
    }
    if (playlist_id.find("Evacuate") != std::string::npos) return StwMissionType::EvacuateTheShelter;
    if (playlist_id.find("Encampment") != std::string::npos) return StwMissionType::DestroyTheEncampments;
    if (playlist_id.find("Survivor") != std::string::npos) return StwMissionType::RescueTheSurvivors;
    return StwMissionType::FightTheStorm;
}

const char* StwMissionTypeName(StwMissionType t) {
    switch (t) {
    case StwMissionType::FightTheStorm: return "fight_the_storm";
    case StwMissionType::RetrieveTheData: return "retrieve_the_data";
    case StwMissionType::RideTheLightning: return "ride_the_lightning";
    case StwMissionType::DeliverTheBomb: return "deliver_the_bomb";
    case StwMissionType::EvacuateTheShelter: return "evacuate_the_shelter";
    case StwMissionType::DestroyTheEncampments: return "destroy_the_encampments";
    case StwMissionType::RescueTheSurvivors: return "rescue_the_survivors";
    case StwMissionType::StormShieldDefense: return "storm_shield_defense";
    case StwMissionType::Endurance: return "endurance";
    case StwMissionType::Ventures: return "ventures";
    case StwMissionType::Dungeons: return "dungeons";
    case StwMissionType::MythicStormKing: return "mythic_storm_king";
    default: return "none";
    }
}

std::string InferZoneName(const std::string& playlist_id) {
    if (playlist_id.find("Stonewood") != std::string::npos) return "Stonewood";
    if (playlist_id.find("Plankerton") != std::string::npos) return "Plankerton";
    if (playlist_id.find("Canny") != std::string::npos) return "CannyValley";
    if (playlist_id.find("Ventures") != std::string::npos) return "Ventures";
    if (playlist_id.find("Dungeon") != std::string::npos) return "Dungeons";
    return "TwinePeaks";
}
const char* const kSurvivorNames[] = {
    "Cedar", "Riggs", "Maya", "Taro", "Ned", "Penny", "Kyle", "Jess"
};
constexpr uint32_t kSurvivorNameCount =
    static_cast<uint32_t>(sizeof(kSurvivorNames) / sizeof(kSurvivorNames[0]));

uint32_t AddSurvivorLocked(const std::string& display_name) {
    if (g_survivors.size() >= 12) return 0;
    StwSurvivor survivor;
    survivor.survivor_id = g_next_survivor_id++;
    survivor.display_name = display_name.empty()
        ? kSurvivorNames[(survivor.survivor_id - 1) % kSurvivorNameCount]
        : display_name;
    g_survivors.push_back(survivor);
    return survivor.survivor_id;
}

uint32_t AddLootPickupLocked(const std::string& kind, const std::string& template_id, uint32_t amount) {
    if (kind.empty() || template_id.empty() || amount == 0) return 0;
    uint32_t active = 0;
    for (const auto& existing : g_loot_pickups) {
        if (!existing.collected) ++active;
    }
    if (active >= 32) return 0;
    StwLootPickup pickup;
    pickup.pickup_id = g_next_pickup_id++;
    pickup.kind = kind;
    pickup.template_id = template_id;
    pickup.amount = amount;
    g_loot_pickups.push_back(pickup);
    return pickup.pickup_id;
}
} // namespace

StwManager& StwManager::Instance() {
    static StwManager inst;
    return inst;
}

bool StwManager::ConfigureMission(const std::string& playlist_id, uint32_t power_level) {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    const auto type = ClassifyStwMission(playlist_id);
    g_mission_type.store(static_cast<int>(type));
    g_zone_name = InferZoneName(playlist_id);
    g_power_level.store(std::clamp<uint32_t>(power_level, 1, 160));
    g_wave.store(1);
    g_bluglo.store(0);
    g_objective_hp.store(100.0);
    g_wave_spawn_accum.store(0.0);
    g_structures_built = 0;
    g_placed_traps.clear();
    g_crafted_weapons.clear();
    g_active_pylons.clear();
    g_active_gadgets = {
        "Gadget_AdrenalineRush",
        "Gadget_HoverTurret",
        "Gadget_Banner",
        "Gadget_SupplyDrop",
        "Gadget_SlowField"
    };
    g_survivors.clear();
    g_loot_pickups.clear();
    g_next_survivor_id = 1;
    g_next_pickup_id = 1;
    g_survivors_rescued_total = 0;
    g_loot_collected_total = 0;
    g_survivor_spawn_accum.store(0.0);
    g_loot_spawn_accum.store(0.0);

    switch (type) {
    case StwMissionType::MythicStormKing:
        g_msk_phase.store(static_cast<int>(MskPhase::CrystalPhase));
        g_objective_timer.store(600.0);
        break;
    case StwMissionType::Endurance:
        g_msk_phase.store(static_cast<int>(MskPhase::Inactive));
        g_objective_timer.store(3600.0);
        break;
    case StwMissionType::StormShieldDefense:
        g_msk_phase.store(static_cast<int>(MskPhase::Inactive));
        g_objective_timer.store(480.0);
        break;
    default:
        g_msk_phase.store(static_cast<int>(MskPhase::Inactive));
        g_objective_timer.store(240.0);
        break;
    }

    g_stw_active.store(true);

    // Seed survivors and world loot pickups for this mission.
    if (type == StwMissionType::RescueTheSurvivors) {
        for (int i = 0; i < 3; ++i) (void)AddSurvivorLocked("");
    } else if (type != StwMissionType::StormShieldDefense && type != StwMissionType::Endurance &&
               type != StwMissionType::MythicStormKing && type != StwMissionType::Dungeons &&
               type != StwMissionType::Ventures) {
        (void)AddSurvivorLocked("");
    }
    (void)AddLootPickupLocked("bluglo", "WorldItem:Bluglo", 2);
    (void)AddLootPickupLocked("bluglo", "WorldItem:Bluglo", 2);
    (void)AddLootPickupLocked("ammo", "WorldItem:AmmoBox", 150);
    (void)AddLootPickupLocked("material", "WorldItem:Wood", 100);
    (void)AddLootPickupLocked("chest", "WorldItem:TreasureChest", 1);

    // Apply hero loadout & spawn initial Husk wave safely via UE reflection when present.
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeZone")) {
            (void)ref.InvokeNamedFunction(gm, "ApplyHeroLoadoutPerks");
            (void)ref.InvokeNamedFunction(gm, "StartMissionObjective");
        }
        (void)ReplicateFounderItemEffects("Hero:HID_Commando_012_Founders_M_SR_T05");
    }

    BotManager::Instance().SpawnHuskWave(1, type, g_power_level.load());
    return true;
}

bool StwManager::IsActive() const { return g_stw_active.load(); }
StwMissionType StwManager::MissionType() const { return static_cast<StwMissionType>(g_mission_type.load()); }
MskPhase StwManager::CurrentMskPhase() const { return static_cast<MskPhase>(g_msk_phase.load()); }
uint32_t StwManager::ActiveWave() const { return g_wave.load(); }
double StwManager::ObjectiveTimerSeconds() const { return g_objective_timer.load(); }
double StwManager::ObjectiveHealth() const { return g_objective_hp.load(); }

bool StwManager::CollectBluGlo(uint32_t amount) {
    if (!g_stw_active.load() || amount == 0) return false;
    g_bluglo.fetch_add(amount);
    return true;
}

bool StwManager::ActivatePylon(const std::string& pylon_kind) {
    if (!g_stw_active.load() || pylon_kind.empty()) return false;
    const uint32_t have = g_bluglo.load();
    if (have < 2) return false;
    g_bluglo.store(have - 2);
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    g_active_pylons.push_back(pylon_kind);
    return true;
}

uint32_t StwManager::SpawnSurvivor(const std::string& display_name) {
    if (!g_stw_active.load()) return 0;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    return AddSurvivorLocked(display_name);
}

uint32_t StwManager::SpawnSurvivorsForMission() {
    if (!g_stw_active.load()) return 0;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    const uint32_t target = (MissionType() == StwMissionType::RescueTheSurvivors) ? 3u : 1u;
    uint32_t spawned = 0;
    for (uint32_t i = 0; i < target; ++i) {
        if (AddSurvivorLocked("") == 0) break;
        ++spawned;
    }
    return spawned;
}

bool StwManager::RescueSurvivor(uint32_t survivor_id) {
    if (!g_stw_active.load() || survivor_id == 0) return false;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    for (auto& survivor : g_survivors) {
        if (survivor.survivor_id == survivor_id && !survivor.rescued) {
            survivor.rescued = true;
            survivor.health = 100.0;
            ++g_survivors_rescued_total;
            g_bluglo.fetch_add(2);
            return true;
        }
    }
    return false;
}

uint32_t StwManager::ActiveSurvivorCount() const {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    uint32_t count = 0;
    for (const auto& survivor : g_survivors) {
        if (!survivor.rescued) ++count;
    }
    return count;
}

uint32_t StwManager::RescuedSurvivorCount() const {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    uint32_t count = 0;
    for (const auto& survivor : g_survivors) {
        if (survivor.rescued) ++count;
    }
    return count;
}

std::vector<StwSurvivor> StwManager::SurvivorsSnapshot() const {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    return g_survivors;
}

uint32_t StwManager::SpawnLootPickup(const std::string& kind, const std::string& template_id, uint32_t amount) {
    if (!g_stw_active.load()) return 0;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    return AddLootPickupLocked(kind, template_id, amount);
}

bool StwManager::CollectLoot(uint32_t pickup_id) {
    if (!g_stw_active.load() || pickup_id == 0) return false;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    for (auto& pickup : g_loot_pickups) {
        if (pickup.pickup_id == pickup_id && !pickup.collected) {
            pickup.collected = true;
            ++g_loot_collected_total;
            if (pickup.kind == "bluglo") {
                g_bluglo.fetch_add(pickup.amount);
            }
            return true;
        }
    }
    return false;
}

uint32_t StwManager::ActiveLootCount() const {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    uint32_t count = 0;
    for (const auto& pickup : g_loot_pickups) {
        if (!pickup.collected) ++count;
    }
    return count;
}

uint32_t StwManager::CollectedLootCount() const {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    uint32_t count = 0;
    for (const auto& pickup : g_loot_pickups) {
        if (pickup.collected) ++count;
    }
    return count;
}

std::vector<StwLootPickup> StwManager::LootSnapshot() const {
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    return g_loot_pickups;
}

bool StwManager::ReplicateFounderItemEffects(const std::string& template_id) {
    if (IsStwItemCraftBlocked(template_id)) return false;
    const auto vfx = ResolveStwFounderVfxProfile(template_id);
    if (!vfx.is_founder_exclusive) return false;

    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* def = ref.FindObjectByFullName(template_id)) {
            (void)ref.InvokeNamedFunction(def, "ApplyFoundersVisualOverride");
            (void)ref.InvokeNamedFunction(def, "ForceNetUpdate");
        } else if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerZone")) {
            (void)ref.InvokeNamedFunction(pc, "ClientReplicateFoundersWeaponFX");
        }
    }
    return true;
}

bool StwManager::CraftSchematic(const std::string& template_id, uint32_t durability) {
    if (!g_stw_active.load() || IsStwItemCraftBlocked(template_id)) return false;
    const auto vfx = ResolveStwFounderVfxProfile(template_id);
    if (vfx.is_founder_exclusive) {
        (void)ReplicateFounderItemEffects(template_id);
    }
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    g_crafted_weapons.push_back({
        template_id,
        std::clamp<uint32_t>(durability, 1, 500),
        std::clamp<uint32_t>(g_power_level.load(), 34, 144),
        vfx.is_founder_exclusive,
        vfx.decal_material_asset
    });
    return true;
}

bool StwManager::PlaceTrap(const std::string& trap_id, uint32_t durability) {
    if (!g_stw_active.load() || IsStwItemCraftBlocked(trap_id)) return false;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    g_placed_traps.push_back({trap_id, std::clamp<uint32_t>(durability, 1, 300), g_power_level.load(), false, ""});
    ++g_structures_built;
    return true;
}

void StwManager::TickMission(double delta_seconds) {
    if (!g_stw_active.load()) return;

    const double remaining = std::max(0.0, g_objective_timer.load() - delta_seconds);
    g_objective_timer.store(remaining);

    const double accum = g_wave_spawn_accum.load() + delta_seconds;
    const auto type = MissionType();
    if (accum >= 45.0) {
        g_wave_spawn_accum.store(0.0);
        const uint32_t next_wave = g_wave.fetch_add(1) + 1;
        BotManager::Instance().SpawnHuskWave(next_wave, type, g_power_level.load());
    } else {
        g_wave_spawn_accum.store(accum);
    }

    // Periodically drop world loot pickups (BluGlo, ammo, materials, consumables, chests).
    const double loot_accum = g_loot_spawn_accum.load() + delta_seconds;
    if (loot_accum >= 25.0) {
        g_loot_spawn_accum.store(0.0);
        struct LootDrop {
            const char* kind;
            const char* template_id;
            uint32_t amount;
        };
        static const LootDrop kLootDrops[] = {
            {"bluglo", "WorldItem:Bluglo", 2},
            {"ammo", "WorldItem:AmmoBox", 150},
            {"material", "WorldItem:Wood", 100},
            {"material", "WorldItem:Stone", 100},
            {"material", "WorldItem:Metal", 100},
            {"consumable", "WorldItem:ShieldPotion", 1},
            {"chest", "WorldItem:TreasureChest", 1},
        };
        constexpr size_t kLootDropCount = sizeof(kLootDrops) / sizeof(kLootDrops[0]);
        static size_t loot_rotation = 0;
        const LootDrop& drop = kLootDrops[loot_rotation++ % kLootDropCount];
        (void)SpawnLootPickup(drop.kind, drop.template_id, drop.amount);
    } else {
        g_loot_spawn_accum.store(loot_accum);
    }

    // Rescue the Survivors: keep a steady roster until the mission cap is reached.
    if (type == StwMissionType::RescueTheSurvivors) {
        const double survivor_accum = g_survivor_spawn_accum.load() + delta_seconds;
        if (survivor_accum >= 20.0) {
            g_survivor_spawn_accum.store(0.0);
            if (ActiveSurvivorCount() < 4 && SurvivorsSnapshot().size() < 8) {
                (void)SpawnSurvivor();
            }
        } else {
            g_survivor_spawn_accum.store(survivor_accum);
        }
    }

    // Advance Mythic Storm King (MSK) boss phases automatically across timer windows.
    if (type == StwMissionType::MythicStormKing) {
        const auto msk = CurrentMskPhase();
        if (msk == MskPhase::CrystalPhase && remaining <= 450.0) {
            g_msk_phase.store(static_cast<int>(MskPhase::HornBreakPhase));
        } else if (msk == MskPhase::HornBreakPhase && remaining <= 300.0) {
            g_msk_phase.store(static_cast<int>(MskPhase::MeteorStormPhase));
        } else if (msk == MskPhase::MeteorStormPhase && remaining <= 120.0) {
            g_msk_phase.store(static_cast<int>(MskPhase::FinalEnragePhase));
        }
    }

    if (remaining <= 0.0) {
        if (type == StwMissionType::MythicStormKing) {
            g_msk_phase.store(static_cast<int>(MskPhase::Defeated));
        }
        GameModeManager::Instance().TriggerMatchEnd(true, g_wave.load() * 8, false);
    }
}

bool StwManager::CommitOutpostAndRewards(bool victory, const std::string& account_id) {
    const auto type = MissionType();
    OutpostSnapshot snap;
    std::string zone;
    std::vector<CraftedSchematicRecord> commit_records;
    uint32_t rescued_count = 0;
    uint32_t loot_count = 0;
    {
        std::lock_guard<std::mutex> lock(g_stw_mtx);
        zone = g_zone_name;
        snap.account_id = account_id;
        snap.theater_id = "outpost0";
        snap.structure_count = g_structures_built;
        snap.trap_count = static_cast<uint32_t>(g_placed_traps.size());
        double dur_sum = 0.0;
        for (const auto& t : g_placed_traps) dur_sum += static_cast<double>(t.durability);
        snap.avg_trap_durability = g_placed_traps.empty() ? 1.0 : (dur_sum / g_placed_traps.size());
        for (const auto& survivor : g_survivors) {
            if (survivor.rescued) ++rescued_count;
        }
        for (const auto& pickup : g_loot_pickups) {
            if (pickup.collected) ++loot_count;
        }

        for (const auto& crafted : g_crafted_weapons) {
            if (IsStwItemCraftBlocked(crafted.template_id)) continue;
            commit_records.push_back({
                crafted.template_id,
                crafted.durability,
                crafted.power_level,
                crafted.is_founder,
                crafted.vfx_profile
            });
        }

        std::ostringstream json;
        json << "{\"zone\":\"" << zone << "\",\"structures\":" << g_structures_built
             << ",\"traps\":" << g_placed_traps.size()
             << ",\"crafted_weapons\":" << commit_records.size()
             << ",\"survivors_rescued\":" << rescued_count
             << ",\"loot_collected\":" << loot_count << "}";
        snap.serialized_state_json = json.str();
    }

    const bool outpost_ok = RewardReporter::Instance().PostOutpostSnapshot(snap);
    bool craft_commit_ok = true;
    if (!commit_records.empty() && !account_id.empty()) {
        const std::string craft_json =
            SerializeCampaignCraftCommitJson(account_id, zone, commit_records);
        craft_commit_ok = RewardReporter::Instance().PostCampaignCraftedInventory(craft_json);
    }

    MatchRewardPayload reward;
    reward.account_id = account_id;
    reward.match_id = GameModeManager::Instance().ActiveMatchId();
    reward.mode = "save_the_world";
    reward.stw_mission_completed = victory;
    reward.stw_mission_type = StwMissionTypeName(type);
    reward.stw_zone = zone;
    reward.msk_mythic_cache = (victory && type == StwMissionType::MythicStormKing);
    reward.xp_earned = victory ? (15000ULL + static_cast<uint64_t>(g_power_level.load()) * 100ULL +
                                  static_cast<uint64_t>(rescued_count) * 500ULL +
                                  static_cast<uint64_t>(loot_count) * 100ULL)
                               : 2500ULL;
    reward.gold_bars_delta = victory ? 250 : 50;
    const bool reward_ok = RewardReporter::Instance().PostMatchReward(reward);

    return outpost_ok && craft_commit_ok && reward_ok;
}

void StwManager::Reset() {
    g_stw_active.store(false);
    g_mission_type.store(static_cast<int>(StwMissionType::None));
    g_msk_phase.store(static_cast<int>(MskPhase::Inactive));
    g_wave.store(0);
    g_bluglo.store(0);
    g_objective_timer.store(0.0);
    g_objective_hp.store(100.0);
    g_survivor_spawn_accum.store(0.0);
    g_loot_spawn_accum.store(0.0);
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    g_survivors.clear();
    g_loot_pickups.clear();
    g_next_survivor_id = 1;
    g_next_pickup_id = 1;
    g_survivors_rescued_total = 0;
    g_loot_collected_total = 0;
    g_placed_traps.clear();
    g_crafted_weapons.clear();
    g_active_pylons.clear();
    g_active_gadgets.clear();
    g_structures_built = 0;
}

namespace {
std::atomic<bool> g_cooldowns_enabled{true};
std::atomic<bool> g_infinite_energy{false};
} // namespace

bool StwManager::GiveMaterial(const std::string& material_id, uint32_t amount) {
    if (material_id.empty() || amount == 0) return false;
    std::lock_guard<std::mutex> lock(g_stw_mtx);
    g_crafted_weapons.push_back({material_id, std::clamp<uint32_t>(amount, 1, 5000)});
    return true;
}

bool StwManager::SetWave(uint32_t wave) {
    if (wave < 1 || wave > 30) return false;
    g_stw_active.store(true);
    g_wave.store(wave);
    g_wave_spawn_accum.store(0.0);
    BotManager::Instance().SpawnHuskWave(wave, MissionType(), g_power_level.load());
    return true;
}

uint32_t StwManager::SkipWave() {
    g_stw_active.store(true);
    const uint32_t next_wave = std::min<uint32_t>(30, g_wave.load() + 1);
    g_wave.store(next_wave);
    g_wave_spawn_accum.store(0.0);
    BotManager::Instance().ClearHusks();
    BotManager::Instance().SpawnHuskWave(next_wave, MissionType(), g_power_level.load());
    return next_wave;
}

bool StwManager::ResetBase(const std::string& account_id) {
    {
        std::lock_guard<std::mutex> lock(g_stw_mtx);
        g_placed_traps.clear();
        g_structures_built = 0;
    }
    g_objective_hp.store(100.0);
    BotManager::Instance().ClearHusks();
    if (!account_id.empty()) {
        OutpostSnapshot snap;
        snap.account_id = account_id;
        snap.theater_id = "outpost0";
        snap.structure_count = 0;
        snap.trap_count = 0;
        snap.avg_trap_durability = 1.0;
        snap.serialized_state_json = "{\"zone\":\"" + g_zone_name + "\",\"structures\":0,\"traps\":0}";
        (void)RewardReporter::Instance().PostOutpostSnapshot(snap);
    }
    return true;
}

bool StwManager::StartMskEncounter() {
    g_stw_active.store(true);
    g_mission_type.store(static_cast<int>(StwMissionType::MythicStormKing));
    g_msk_phase.store(static_cast<int>(MskPhase::CrystalPhase));
    g_objective_timer.store(600.0);
    g_objective_hp.store(100.0);
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeZone")) {
            (void)ref.InvokeNamedFunction(gm, "StartStormKingEncounter");
        }
    }
    return true;
}

void StwManager::SetAbilityCooldownsEnabled(bool enabled) {
    g_cooldowns_enabled.store(enabled);
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerZone")) {
            const uint8_t free_cd = enabled ? 0 : 1;
            (void)ref.WritePropertyBytes(pc, "bNoAbilityCooldowns", &free_cd, sizeof(free_cd));
        }
    }
}

void StwManager::SetInfiniteEnergy(bool infinite) {
    g_infinite_energy.store(infinite);
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerZone")) {
            const uint8_t inf = infinite ? 1 : 0;
            (void)ref.WritePropertyBytes(pc, "bInfiniteEnergy", &inf, sizeof(inf));
        }
    }
}

void StwManager::SetPowerLevelOverride(uint32_t power_level) {
    const uint32_t clamped = std::clamp<uint32_t>(power_level, 1, 145);
    g_power_level.store(clamped);
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeZone")) {
            (void)ref.WritePropertyBytes(gm, "OverridePowerLevel", &clamped, sizeof(clamped));
        }
    }
}

bool StwManager::AbilityCooldownsEnabled() const { return g_cooldowns_enabled.load(); }
bool StwManager::InfiniteEnergyEnabled() const { return g_infinite_energy.load(); }
uint32_t StwManager::EffectivePowerLevel() const { return g_power_level.load(); }

} // namespace ProjectR::Server
