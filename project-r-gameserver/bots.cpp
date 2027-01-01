#include "ue5_reflection.hpp"
#include "gameplay_data.hpp"
#include "boss_vendor_ai.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <mutex>
#include <vector>

namespace ProjectR::Server {

namespace {
enum class AiRole : uint8_t {
    BattleRoyaleBot,
    HireableFollowerNpc,
    Boss,
    Henchman,
    GoldBarVendor,
    StwHusk,
    StwHuskyHusk,
    StwLobber,
    StwSmasher,
    StwTaker,
    StwBlaster,
    StwFlinger,
    StwMistMonster
};

enum class AiState : uint8_t {
    Patrol,
    Harvest,
    Loot,
    Build,
    Combat,
    Heal,
    FollowPlayer,
    ReviveTeammate,
    AssaultObjective
};

struct BotActorState {
    uint32_t bot_index = 0;
    std::string display_name;
    AiRole role = AiRole::BattleRoyaleBot;
    AiState state = AiState::Patrol;
    ProjectR::UE5::FVector location{};
    float health = 100.0f;
    float shield = 100.0f;
    uint32_t mats = 0;
    bool alive = true;
    bool hired = false;
    bool drops_keycard = false;
    double action_cooldown = 0.0;
    ProjectR::UE5::UObject* controller = nullptr;
};

std::atomic<uint32_t> g_configured_bots{99};
std::mutex g_bots_mtx;
std::vector<BotActorState> g_bots;
} // namespace

BotManager& BotManager::Instance() {
    static BotManager inst;
    return inst;
}

void BotManager::ConfigureBotFill(uint32_t count) {
    g_configured_bots.store(std::min<uint32_t>(count, 99));
}

uint32_t BotManager::ActiveBotCount() const {
    std::lock_guard<std::mutex> lock(g_bots_mtx);
    uint32_t alive = 0;
    for (const auto& b : g_bots) {
        if (b.alive) ++alive;
    }
    return alive;
}

void BotManager::ClearAll() {
    std::lock_guard<std::mutex> lock(g_bots_mtx);
    g_bots.clear();
}

void BotManager::SpawnBotsForMatch() {
    SpawnBotsForMatch(GameModeManager::Instance().IsLateGame(),
                      GameModeManager::Instance().CurrentMode() == GamePlaylistMode::SaveTheWorld);
}

void BotManager::SpawnBotsForMatch(bool late_game, bool is_stw) {
    std::lock_guard<std::mutex> lock(g_bots_mtx);
    g_bots.clear();
    if (is_stw) return; // STW spawns Husks via SpawnHuskWave

    const uint32_t count = late_game ? 99u : g_configured_bots.load();
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    ProjectR::UE5::UObject* bot_cdo = ref.IsInitialized()
                                          ? ref.FindObjectByFullName("FortAthenaAIBotController")
                                          : nullptr;

    const std::string era_id = ref.Capabilities().era_id;
    for (uint32_t i = 0; i < count; ++i) {
        BotActorState bot;
        bot.bot_index = i + 1;
        static const char* kBotPrefixes[] = {
            "Shadow", "Nova", "Rogue", "Frost", "Blaze", "Storm",
            "Echo", "Lucky", "Turbo", "Mystic", "Solar", "Pixel"
        };
        static const char* kBotSuffixes[] = {
            "Wolf", "Fox", "Hawk", "Fang", "Sniper", "Rider",
            "King", "Ace", "Bolt", "Viper", "Ghost", "Ninja"
        };
        bot.display_name = std::string(kBotPrefixes[i % 12]) + kBotSuffixes[(i / 12) % 12];
        bot.role = AiRole::BattleRoyaleBot;
        bot.state = late_game ? AiState::Combat : AiState::Loot;
        if (late_game) {
            const double angle = (static_cast<double>(i) / std::max<uint32_t>(1, count)) * 6.2831853;
            const double ring = 2100.0 * (0.25 + 0.75 * static_cast<double>(i % 7) / 6.0);
            const auto center = ProjectR::Gameplay::PickServerSpawnPoint(era_id, false, 0, false).position;
            bot.location = {center.X + std::cos(angle) * ring, center.Y + std::sin(angle) * ring, center.Z + 400.0};
        } else {
            const auto sp = ProjectR::Gameplay::PickServerSpawnPoint(era_id, false, i, false);
            bot.location = {sp.position.X, sp.position.Y, sp.position.Z};
        }
        bot.health = 100.0f;
        bot.shield = late_game ? 100.0f : 0.0f;
        bot.mats = late_game ? 1500 : 100;
        bot.alive = true;
        bot.controller = bot_cdo;
        g_bots.push_back(std::move(bot));
    }
}

void BotManager::SpawnHireableNpcAndBosses(const ProjectR::UE5::EraCapabilities& caps) {
    if (!caps.supports_hireable_npcs && !caps.supports_gold_bars) return;
    std::lock_guard<std::mutex> lock(g_bots_mtx);
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    ProjectR::UE5::UObject* npc_cls = ref.IsInitialized()
                                          ? ref.FindObjectByFullName("FortAthenaAIBotController")
                                          : nullptr;

    const auto npc_sp = ProjectR::Gameplay::PickServerSpawnPoint(caps.era_id, false, 1, false);
    const auto boss_sp = ProjectR::Gameplay::PickServerSpawnPoint(caps.era_id, false, 0, false);

    if (caps.supports_hireable_npcs) {
        BotActorState follower;
        follower.bot_index = 9001;
        follower.display_name = "Specialist";
        follower.role = AiRole::HireableFollowerNpc;
        follower.state = AiState::Patrol;
        follower.location = {npc_sp.position.X, npc_sp.position.Y, npc_sp.position.Z};
        follower.health = 250.0f;
        follower.controller = npc_cls;
        g_bots.push_back(std::move(follower));
    }

    BotActorState boss;
    boss.bot_index = 9100;
    boss.display_name = "Vault Warden";
    boss.role = AiRole::Boss;
    boss.state = AiState::Patrol;
    boss.location = {boss_sp.position.X, boss_sp.position.Y, boss_sp.position.Z};
    boss.health = 500.0f;
    boss.shield = 250.0f;
    boss.drops_keycard = true;
    boss.controller = npc_cls;
    g_bots.push_back(std::move(boss));

    for (uint32_t h = 0; h < 2; ++h) {
        BotActorState hench;
        hench.bot_index = 9101 + h;
        hench.display_name = "Henchman " + std::to_string(h + 1);
        hench.role = AiRole::Henchman;
        hench.state = AiState::Patrol;
        hench.location = {boss_sp.position.X + (h == 0 ? 350.0 : -350.0), boss_sp.position.Y + 200.0, boss_sp.position.Z};
        hench.health = 150.0f;
        hench.shield = 100.0f;
        hench.controller = npc_cls;
        g_bots.push_back(std::move(hench));
    }

    if (caps.supports_gold_bars) {
        BotActorState vendor;
        vendor.bot_index = 9200;
        vendor.display_name = "Weapon Upgrader";
        vendor.role = AiRole::GoldBarVendor;
        vendor.state = AiState::Patrol;
        vendor.location = {-1800.0, -900.0, 500.0};
        vendor.health = 400.0f;
        vendor.controller = npc_cls;
        g_bots.push_back(std::move(vendor));
    }
}

void BotManager::SpawnHuskWave(uint32_t wave_number, StwMissionType mission_type, uint32_t power_level) {
    static const AiRole kWavePool[] = {
        AiRole::StwHusk, AiRole::StwHuskyHusk, AiRole::StwLobber, AiRole::StwSmasher,
        AiRole::StwTaker, AiRole::StwBlaster, AiRole::StwFlinger, AiRole::StwMistMonster
    };
    const uint32_t husk_count = std::clamp<uint32_t>(
        8 + wave_number * 4 + (mission_type == StwMissionType::Endurance ? 8 : 0), 8, 48);
    const float hp_scale = 1.0f + static_cast<float>(power_level) * 0.04f;

    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    ProjectR::UE5::UObject* husk_cls = ref.IsInitialized()
                                           ? ref.FindObjectByFullName("FortAIPawn")
                                           : nullptr;

    std::lock_guard<std::mutex> lock(g_bots_mtx);
    for (uint32_t i = 0; i < husk_count; ++i) {
        BotActorState husk;
        husk.bot_index = 10000 + wave_number * 100 + i;
        husk.role = kWavePool[i % 8];
        husk.state = AiState::AssaultObjective;
        const double angle = (static_cast<double>(i) / static_cast<double>(husk_count)) * 6.2831853;
        husk.location = {std::cos(angle) * 2800.0, std::sin(angle) * 2800.0, 120.0};
        husk.health = 100.0f * hp_scale * (husk.role == AiRole::StwSmasher ? 4.0f : 1.0f);
        husk.alive = true;
        husk.controller = husk_cls;
        husk.display_name = "Husk " + std::to_string(i + 1);
        g_bots.push_back(std::move(husk));
    }
}

void BotManager::ClearHusks() {
    std::lock_guard<std::mutex> lock(g_bots_mtx);
    g_bots.erase(
        std::remove_if(g_bots.begin(), g_bots.end(), [](const BotActorState& b) {
            return b.role >= AiRole::StwHusk && b.role <= AiRole::StwMistMonster;
        }),
        g_bots.end());
}

bool BotManager::SpawnCustomHuskGroup(const std::string& husk_type, uint32_t power_level, uint32_t count) {
    if (count == 0 || count > 50) return false;
    AiRole role = AiRole::StwHusk;
    float role_mult = 1.0f;
    if (husk_type == "smasher") {
        role = AiRole::StwSmasher;
        role_mult = 4.5f;
    } else if (husk_type == "taker") {
        role = AiRole::StwTaker;
        role_mult = 2.0f;
    } else if (husk_type == "blaster") {
        role = AiRole::StwBlaster;
        role_mult = 2.5f;
    } else if (husk_type == "flinger") {
        role = AiRole::StwFlinger;
        role_mult = 2.2f;
    }

    const uint32_t clamped_pl = std::clamp<uint32_t>(power_level, 1, 160);
    const float hp_scale = 1.0f + static_cast<float>(clamped_pl) * 0.04f;
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    ProjectR::UE5::UObject* husk_cls = ref.IsInitialized()
                                           ? ref.FindObjectByFullName("FortAIPawn")
                                           : nullptr;

    std::lock_guard<std::mutex> lock(g_bots_mtx);
    for (uint32_t i = 0; i < count; ++i) {
        BotActorState husk;
        husk.bot_index = 20000 + static_cast<uint32_t>(g_bots.size()) + i;
        husk.role = role;
        husk.state = AiState::AssaultObjective;
        const double angle = (static_cast<double>(i) / static_cast<double>(count)) * 6.2831853;
        husk.location = {std::cos(angle) * 2200.0, std::sin(angle) * 2200.0, 120.0};
        husk.health = 100.0f * hp_scale * role_mult;
        husk.alive = true;
        husk.controller = husk_cls;
        husk.display_name = "STW_Custom_" + husk_type + "_PL" + std::to_string(clamped_pl) + "_" + std::to_string(i + 1);
        g_bots.push_back(std::move(husk));
    }
    return true;
}

void BotManager::TickBots(double delta_seconds) {
    TickBots(delta_seconds,
             GameModeManager::Instance().StormRadius() * 0.85,
             GameModeManager::Instance().CurrentMode() == GamePlaylistMode::SaveTheWorld);
}

void BotManager::TickBots(double delta_seconds, double safe_radius, bool is_stw) {
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    std::lock_guard<std::mutex> lock(g_bots_mtx);

    for (auto& bot : g_bots) {
        if (!bot.alive) continue;
        if (bot.action_cooldown > 0.0) {
            bot.action_cooldown = std::max(0.0, bot.action_cooldown - delta_seconds);
        }

        const auto prev = bot.location;
        const double dist = std::sqrt(bot.location.X * bot.location.X + bot.location.Y * bot.location.Y);

        if (is_stw) {
            // Husks actively path toward the mission objective at (0,0) and attack when in range.
            if (dist > 180.0) {
                const double speed = (bot.role == AiRole::StwTaker) ? 420.0
                                   : (bot.role == AiRole::StwSmasher) ? 260.0
                                                                      : 220.0;
                const double step = speed * delta_seconds;
                bot.location.X -= (bot.location.X / dist) * step;
                bot.location.Y -= (bot.location.Y / dist) * step;
            } else if (bot.action_cooldown <= 0.0) {
                bot.action_cooldown = 1.5;
                if (bot.controller && ref.IsInitialized()) {
                    (void)ref.InvokeNamedFunction(bot.controller, "TriggerMeleeAttack");
                }
            }
            continue;
        }

        if (bot.role == AiRole::GoldBarVendor) continue;

        if (bot.role == AiRole::Boss || bot.role == AiRole::Henchman || bot.role == AiRole::HireableFollowerNpc) {
            ProjectR::Ai::NpcBlackboard bb;
            bb.role = (bot.role == AiRole::Boss) ? ProjectR::Ai::NpcRole::Boss
                    : (bot.role == AiRole::Henchman) ? ProjectR::Ai::NpcRole::Henchman
                                                     : ProjectR::Ai::NpcRole::HireableFollower;
            bb.npc_id = bot.display_name;
            bb.current_pos = {bot.location.X, bot.location.Y, bot.location.Z};
            bb.health = bot.health;
            bb.max_health = (bot.role == AiRole::Boss) ? 500.0f : (bot.role == AiRole::HireableFollowerNpc) ? 250.0f : 150.0f;
            bb.shield = bot.shield;
            bb.alive = bot.alive;
            bb.hired = bot.hired;
            bb.time_since_last_shot = std::max(0.0, 2.0 - bot.action_cooldown);
            const auto decision = ProjectR::Ai::EvaluateNpcBehaviorTree(bb, ref.Capabilities().era_id);
            if (decision.action == ProjectR::Ai::BtAction::DropKeycardAndMythic) {
                bot.alive = false;
                continue;
            }
            if (decision.action == ProjectR::Ai::BtAction::PatrolPoi ||
                decision.action == ProjectR::Ai::BtAction::AlertAndPursue ||
                decision.action == ProjectR::Ai::BtAction::TakeCoverRetreat) {
                const double speed = decision.target_speed_uu > 0.0 ? decision.target_speed_uu : 210.0;
                const double angle = static_cast<double>(bot.bot_index) + bot.action_cooldown;
                bot.location.X += std::cos(angle) * speed * delta_seconds * 0.25;
                bot.location.Y += std::sin(angle) * speed * delta_seconds * 0.25;
            }
            if (decision.fire_weapon && bot.controller && ref.IsInitialized()) {
                (void)ref.InvokeNamedFunction(bot.controller, "FireWeapon");
            }
            (void)ServerShield::Instance().ValidatePlayerMovement(
                bot.display_name, prev, bot.location, delta_seconds);
            continue;
        }

        if (dist > safe_radius && dist > 1.0) {
            const double step = 360.0 * delta_seconds;
            bot.location.X -= (bot.location.X / dist) * step;
            bot.location.Y -= (bot.location.Y / dist) * step;
        } else if (bot.action_cooldown <= 0.0) {
            // Rotate bot tactical behavior: Loot -> Harvest -> Build -> Combat -> Heal.
            bot.action_cooldown = 2.0;
            if (bot.health < 65.0f) {
                bot.state = AiState::Heal;
                bot.health = std::min(100.0f, bot.health + 15.0f);
            } else if (bot.role == AiRole::HireableFollowerNpc && bot.hired) {
                bot.state = AiState::FollowPlayer;
            } else if (bot.mats < 200) {
                bot.state = AiState::Harvest;
                bot.mats += 30;
            } else {
                bot.state = (bot.state == AiState::Combat) ? AiState::Build : AiState::Combat;
            }

            if (bot.controller && ref.IsInitialized()) {
                (void)ref.InvokeNamedFunction(bot.controller, "MoveToLocation");
            }
        }

        (void)ServerShield::Instance().ValidatePlayerMovement(
            bot.display_name, prev, bot.location, delta_seconds);
    }
}

} // namespace ProjectR::Server
