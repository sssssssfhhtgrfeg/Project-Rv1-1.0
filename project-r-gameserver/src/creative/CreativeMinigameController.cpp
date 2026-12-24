#include "CreativeMinigameController.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>

namespace ProjectR::Creative {

namespace {
std::string LowerTrimmed(std::string s) {
    for (char& ch : s) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    return s;
}

bool ParseBoolOpt(const std::string& v, bool fallback) {
    const std::string l = LowerTrimmed(v);
    if (l == "true" || l == "1" || l == "yes" || l == "on") return true;
    if (l == "false" || l == "0" || l == "no" || l == "off") return false;
    return fallback;
}
} // namespace

CreativeMinigameController& CreativeMinigameController::Instance() {
    static CreativeMinigameController inst;
    return inst;
}

void CreativeMinigameController::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    runtimes_.clear();
}

void CreativeMinigameController::ConfigureSettings(uint32_t volume_id, const MinigameSettings& settings) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto& rt = runtimes_[volume_id];
    rt.settings = settings;
    SyncSettingsToNative(rt);
}

bool CreativeMinigameController::ApplySettingOption(uint32_t volume_id,
                                                    const std::string& key,
                                                    const std::string& value) {
    if (key.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    auto& rt = runtimes_[volume_id];
    const std::string k = LowerTrimmed(key);
    if (k == "time_limit_seconds" || k == "timelimit") {
        rt.settings.time_limit_seconds = static_cast<uint32_t>(std::max(0L, std::strtol(value.c_str(), nullptr, 10)));
    } else if (k == "join_in_progress" || k == "joininprogress") {
        rt.settings.join_in_progress = LowerTrimmed(value);
    } else if (k == "spawn_limit" || k == "spawnlimit") {
        rt.settings.spawn_limit = static_cast<uint32_t>(std::max(0L, std::strtol(value.c_str(), nullptr, 10)));
    } else if (k == "max_health" || k == "maxhealth") {
        rt.settings.max_health = std::max(1.0, std::strtod(value.c_str(), nullptr));
    } else if (k == "max_shield" || k == "maxshield") {
        rt.settings.max_shield = std::max(0.0, std::strtod(value.c_str(), nullptr));
    } else if (k == "infinite_ammo" || k == "infiniteammo") {
        rt.settings.infinite_ammo = ParseBoolOpt(value, false);
    } else if (k == "infinite_resources" || k == "infiniteresources") {
        rt.settings.infinite_resources = ParseBoolOpt(value, false);
    } else if (k == "environment_damage" || k == "environmentdamage") {
        rt.settings.environment_damage = LowerTrimmed(value);
    } else if (k == "allow_building" || k == "allowbuilding") {
        rt.settings.allow_building = LowerTrimmed(value);
    } else if (k == "fall_damage" || k == "falldamage") {
        rt.settings.fall_damage = ParseBoolOpt(value, true);
    } else if (k == "glider_redeploy" || k == "gliderredeploy") {
        rt.settings.glider_redeploy = ParseBoolOpt(value, true);
    } else if (k == "gravity") {
        rt.settings.gravity = LowerTrimmed(value);
    } else if (k == "time_of_day" || k == "timeofday") {
        rt.settings.time_of_day = LowerTrimmed(value);
    } else if (k == "fog_thickness" || k == "fogthickness") {
        rt.settings.fog_thickness = LowerTrimmed(value);
    } else if (k == "win_condition" || k == "wincondition") {
        rt.settings.win_condition = LowerTrimmed(value);
    } else {
        return false;
    }

    SyncSettingsToNative(rt);
    return true;
}

MinigameSettings CreativeMinigameController::GetSettings(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    return (it != runtimes_.end()) ? it->second.settings : MinigameSettings{};
}

EFortMinigameState CreativeMinigameController::CurrentState(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    return (it != runtimes_.end()) ? it->second.state : EFortMinigameState::PreGame;
}

double CreativeMinigameController::ElapsedSeconds(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    return (it != runtimes_.end()) ? it->second.elapsed_seconds : 0.0;
}

std::string CreativeMinigameController::LastWinnerAccountId(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    return (it != runtimes_.end()) ? it->second.winner_account_id : "";
}

bool CreativeMinigameController::StartMinigame(uint32_t volume_id,
                                               const std::vector<std::string>& player_accounts) {
    auto& vm = CreativeVolumeManager::Instance();
    CreativeVolumeState vol_snap{};
    if (!vm.GetVolumeSnapshot(volume_id, vol_snap)) return false;

    auto& engine = CreativeDeviceEngine::Instance();
    auto& phone = CreativePhoneHandler::Instance();
    auto& bridge = CreativeReflectionBridge::Instance();

    // PreGame snapshot before transitions
    engine.SnapshotAndClearPreGameState(volume_id);

    std::lock_guard<std::mutex> lock(mtx_);
    auto& rt = runtimes_[volume_id];
    rt.pre_game_actor_snapshot = vol_snap.placed_actors;
    rt.player_built_structures.clear();
    rt.elapsed_seconds = 0.0;
    rt.winner_account_id.clear();
    rt.players.clear();
    rt.state = EFortMinigameState::InProgress;
    if (!rt.native_minigame) {
        rt.native_minigame = bridge.ResolveObject("FortMinigame");
    }

    uint32_t idx = 0;
    for (const auto& account_id : player_accounts) {
        if (account_id.empty()) continue;

        // Strip WID_CreativeTool, disable Flight and Phase, spawn players on PlayerSpawnPads.
        (void)phone.HandleTogglePhase(account_id, volume_id, false);
        if (ProjectR::UE5::UObject* pc = bridge.ResolveObject("FortPlayerControllerAthena")) {
            (void)bridge.SafeProcessEvent(pc, "RemoveCreativePhone");
        }

        PlayerCreativeRuntimeState p_state{};
        p_state.account_id = account_id;
        p_state.team_index = (idx % 2) + 1;
        p_state.max_health = rt.settings.max_health;
        p_state.health = rt.settings.max_health;
        p_state.max_shield = rt.settings.max_shield;
        p_state.shield = rt.settings.max_shield;
        p_state.allow_building = (rt.settings.allow_building != "none");
        engine.UpsertPlayer(p_state);

        const CreativeVec3 spawn_loc = engine.SelectSpawnLocationForPlayer(volume_id, account_id);
        p_state.location = spawn_loc;
        engine.UpsertPlayer(p_state);

        MinigamePlayerSession ps{};
        ps.account_id = account_id;
        ps.team_index = p_state.team_index;
        ps.creative_phone_stripped = true;
        ps.spawn_location = spawn_loc;
        rt.players[account_id] = std::move(ps);
        ++idx;
    }

    if (rt.native_minigame) {
        (void)bridge.WriteInt32(rt.native_minigame, "CurrentState", static_cast<int32_t>(rt.state));
        (void)bridge.SafeProcessEvent(rt.native_minigame, "StartMinigame");
        (void)bridge.SafeProcessEvent(rt.native_minigame, "OnRep_CurrentState");
    }
    return true;
}

bool CreativeMinigameController::HandleJoinInProgress(uint32_t volume_id, const std::string& account_id) {
    if (account_id.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    if (it == runtimes_.end() || it->second.state != EFortMinigameState::InProgress) return false;

    auto& rt = it->second;
    MinigamePlayerSession ps{};
    ps.account_id = account_id;
    ps.team_index = static_cast<uint32_t>((rt.players.size() % 2) + 1);
    ps.creative_phone_stripped = true;
    ps.spectating = (rt.settings.join_in_progress == "spectate" ||
                     rt.settings.join_in_progress == "wait_next_round");

    auto& engine = CreativeDeviceEngine::Instance();
    if (!ps.spectating) {
        PlayerCreativeRuntimeState p_state{};
        p_state.account_id = account_id;
        p_state.team_index = ps.team_index;
        p_state.max_health = rt.settings.max_health;
        p_state.health = rt.settings.max_health;
        p_state.max_shield = rt.settings.max_shield;
        p_state.shield = rt.settings.max_shield;
        p_state.location = engine.SelectSpawnLocationForPlayer(volume_id, account_id);
        ps.spawn_location = p_state.location;
        engine.UpsertPlayer(p_state);
    }

    rt.players[account_id] = std::move(ps);
    return true;
}

bool CreativeMinigameController::RecordElimination(uint32_t volume_id,
                                                   const std::string& killer_id,
                                                   const std::string& victim_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    if (it == runtimes_.end() || it->second.state != EFortMinigameState::InProgress) return false;
    auto& rt = it->second;

    if (!killer_id.empty()) {
        if (auto kit = rt.players.find(killer_id); kit != rt.players.end()) {
            ++kit->second.eliminations;
        }
        CreativeDeviceEngine::Instance().ApplyEliminationRewards(volume_id, killer_id);
    }
    if (!victim_id.empty()) {
        if (auto vit = rt.players.find(victim_id); vit != rt.players.end()) {
            ++vit->second.deaths;
            if (rt.settings.spawn_limit > 0 && vit->second.deaths >= rt.settings.spawn_limit) {
                vit->second.spectating = true;
            }
        }
    }

    if (rt.settings.win_condition == "last_standing") {
        uint32_t alive_count = 0;
        std::string last_alive;
        for (const auto& [pid, ps] : rt.players) {
            if (!ps.spectating) {
                ++alive_count;
                last_alive = pid;
            }
        }
        if (alive_count <= 1 && rt.players.size() > 1) {
            rt.winner_account_id = last_alive;
        }
    }
    return true;
}

bool CreativeMinigameController::RecordPlayerBuiltStructure(uint32_t volume_id,
                                                            const std::string& structure_id) {
    if (structure_id.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    if (it == runtimes_.end() || it->second.state != EFortMinigameState::InProgress) return false;
    it->second.player_built_structures.push_back(structure_id);
    return true;
}

void CreativeMinigameController::TickMinigame(uint32_t volume_id, double delta_seconds) {
    if (delta_seconds <= 0.0) return;
    bool running = false;
    bool expired = false;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        auto it = runtimes_.find(volume_id);
        if (it == runtimes_.end()) return;
        auto& rt = it->second;
        running = (rt.state == EFortMinigameState::InProgress);
        if (running) {
            rt.elapsed_seconds += delta_seconds;
            if (rt.settings.time_limit_seconds > 0 &&
                rt.elapsed_seconds >= static_cast<double>(rt.settings.time_limit_seconds)) {
                expired = true;
            }
        }
    }

    CreativeDeviceEngine::Instance().TickDevices(volume_id, delta_seconds, running);
    if (expired) {
        (void)EndGame(volume_id, "TimeExpired");
    }
}

bool CreativeMinigameController::EndGame(uint32_t volume_id, const std::string& reason) {
    std::vector<PlacedCreativeActorRecord> snapshot_to_restore;
    std::vector<std::string> players_to_regrant;
    std::string winner;
    ProjectR::UE5::UObject* native_mg = nullptr;

    {
        std::lock_guard<std::mutex> lock(mtx_);
        auto it = runtimes_.find(volume_id);
        if (it == runtimes_.end()) return false;
        auto& rt = it->second;
        rt.state = (reason == "TimeExpired") ? EFortMinigameState::PostGameTimeExpired
                                             : EFortMinigameState::PostGameEndCondition;
        if (rt.winner_account_id.empty()) {
            rt.winner_account_id = ComputeWinnerUnlocked(rt);
        }
        winner = rt.winner_account_id;
        rt.player_built_structures.clear();
        snapshot_to_restore = rt.pre_game_actor_snapshot;
        for (const auto& [pid, _] : rt.players) {
            players_to_regrant.push_back(pid);
        }
        native_mg = rt.native_minigame;
        rt.state = EFortMinigameState::PreGame;
    }

    // Restore PreGame island actor snapshot, device snapshot, and re-grant Creative Phone in Create mode.
    (void)CreativeVolumeManager::Instance().RestoreVolumeActors(volume_id, snapshot_to_restore);
    CreativeDeviceEngine::Instance().RestoreVolumeDevicesSnapshot(volume_id);
    auto& vm = CreativeVolumeManager::Instance();
    for (const auto& pid : players_to_regrant) {
        (void)vm.OnPlayerEnterVolume(pid, volume_id);
    }

    if (native_mg) {
        auto& bridge = CreativeReflectionBridge::Instance();
        (void)bridge.WriteInt32(native_mg, "CurrentState", static_cast<int32_t>(EFortMinigameState::PreGame));
        (void)bridge.SafeProcessEvent(native_mg, "EndGame");
        (void)bridge.SafeProcessEvent(native_mg, "OnRep_CurrentState");
    }
    (void)winner;
    return true;
}

bool CreativeMinigameController::ResetGame(uint32_t volume_id) {
    return EndGame(volume_id, "Reset");
}

std::vector<std::string> CreativeMinigameController::ActiveTransientStructures(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = runtimes_.find(volume_id);
    return (it != runtimes_.end()) ? it->second.player_built_structures : std::vector<std::string>{};
}

bool CreativeMinigameController::IsDeviceVisibleInCurrentState(uint32_t volume_id,
                                                               const DeviceInstanceState& dev) const {
    if (CurrentState(volume_id) == EFortMinigameState::InProgress) {
        return dev.visible_during_game;
    }
    return true;
}

void CreativeMinigameController::SyncSettingsToNative(VolumeMinigameRuntime& rt) {
    auto& bridge = CreativeReflectionBridge::Instance();
    if (!rt.native_settings) {
        rt.native_settings = bridge.ResolveObject("FortMinigameSettingsBuilding");
    }
    if (!rt.native_settings) return;
    (void)bridge.WriteInt32(rt.native_settings, "TimeLimit", static_cast<int32_t>(rt.settings.time_limit_seconds));
    (void)bridge.WriteInt32(rt.native_settings, "SpawnLimit", static_cast<int32_t>(rt.settings.spawn_limit));
    (void)bridge.WriteFloat(rt.native_settings, "MaxHealth", static_cast<float>(rt.settings.max_health));
    (void)bridge.WriteFloat(rt.native_settings, "MaxShield", static_cast<float>(rt.settings.max_shield));
    (void)bridge.WriteBool(rt.native_settings, "bInfiniteAmmo", rt.settings.infinite_ammo);
    (void)bridge.WriteBool(rt.native_settings, "bInfiniteResources", rt.settings.infinite_resources);
    (void)bridge.WriteBool(rt.native_settings, "bFallDamage", rt.settings.fall_damage);
    (void)bridge.WriteBool(rt.native_settings, "bGliderRedeploy", rt.settings.glider_redeploy);
    (void)bridge.SafeProcessEvent(rt.native_settings, "ApplyMinigameSettings");
}

std::string CreativeMinigameController::ComputeWinnerUnlocked(const VolumeMinigameRuntime& rt) const {
    std::string best_player;
    int32_t best_metric = -1;
    for (const auto& [pid, ps] : rt.players) {
        int32_t metric = static_cast<int32_t>(ps.eliminations);
        if (rt.settings.win_condition == "highest_score") {
            PlayerCreativeRuntimeState p_state{};
            if (CreativeDeviceEngine::Instance().GetPlayerState(pid, p_state)) {
                metric = p_state.score;
            }
        }
        if (metric > best_metric) {
            best_metric = metric;
            best_player = pid;
        }
    }
    return best_player;
}

} // namespace ProjectR::Creative
