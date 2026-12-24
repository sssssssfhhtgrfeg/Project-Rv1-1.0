#pragma once

#include "CreativeDeviceEngine.hpp"
#include "CreativePhoneHandler.hpp"
#include "CreativeVolumeManager.hpp"

#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace ProjectR::Creative {

enum class EFortMinigameState : uint8_t {
    PreGame = 0,
    Setup = 1,
    Transitioning = 2,
    WaitingForCameras = 3,
    Warmup = 4,
    InProgress = 5,
    PostGameTimeExpired = 6,
    PostGameEndCondition = 7,
    PostGameAbandon = 8,
    PostGameResetting = 9,
};

struct MinigameSettings {
    uint32_t time_limit_seconds = 0; // 0 = Infinite
    std::string join_in_progress = "spawn"; // spawn | spectate | wait_next_round
    uint32_t spawn_limit = 0; // 0 = Infinite
    double max_health = 100.0;
    double max_shield = 100.0;
    bool infinite_ammo = false;
    bool infinite_resources = false;
    std::string environment_damage = "all"; // all | player_built_only | off
    std::string allow_building = "all";     // all | none | traps_only
    bool fall_damage = true;
    bool glider_redeploy = true;
    std::string gravity = "normal";
    std::string time_of_day = "default";
    std::string fog_thickness = "default";
    std::string win_condition = "most_eliminations"; // most_eliminations | highest_score | last_standing
};

struct MinigamePlayerSession {
    std::string account_id;
    uint32_t team_index = 1;
    uint32_t deaths = 0;
    uint32_t eliminations = 0;
    bool spectating = false;
    bool creative_phone_stripped = false;
    CreativeVec3 spawn_location{};
};

class CreativeMinigameController {
public:
    static CreativeMinigameController& Instance();

    void Reset();
    void ConfigureSettings(uint32_t volume_id, const MinigameSettings& settings);
    bool ApplySettingOption(uint32_t volume_id, const std::string& key, const std::string& value);
    MinigameSettings GetSettings(uint32_t volume_id) const;

    EFortMinigameState CurrentState(uint32_t volume_id) const;
    double ElapsedSeconds(uint32_t volume_id) const;
    std::string LastWinnerAccountId(uint32_t volume_id) const;

    // Lifecycle transitions corresponding to AFortMinigame
    bool StartMinigame(uint32_t volume_id, const std::vector<std::string>& player_accounts);
    bool HandleJoinInProgress(uint32_t volume_id, const std::string& account_id);
    bool RecordElimination(uint32_t volume_id, const std::string& killer_id, const std::string& victim_id);
    bool RecordPlayerBuiltStructure(uint32_t volume_id, const std::string& structure_id);

    void TickMinigame(uint32_t volume_id, double delta_seconds);
    bool EndGame(uint32_t volume_id, const std::string& reason = "EndCondition");
    bool ResetGame(uint32_t volume_id);

    std::vector<std::string> ActiveTransientStructures(uint32_t volume_id) const;
    bool IsDeviceVisibleInCurrentState(uint32_t volume_id, const DeviceInstanceState& dev) const;

private:
    CreativeMinigameController() = default;

    struct VolumeMinigameRuntime {
        EFortMinigameState state = EFortMinigameState::PreGame;
        MinigameSettings settings{};
        double elapsed_seconds = 0.0;
        std::string winner_account_id;
        std::vector<PlacedCreativeActorRecord> pre_game_actor_snapshot;
        std::vector<std::string> player_built_structures;
        std::unordered_map<std::string, MinigamePlayerSession> players;
        ProjectR::UE5::UObject* native_minigame = nullptr;
        ProjectR::UE5::UObject* native_settings = nullptr;
    };

    void SyncSettingsToNative(VolumeMinigameRuntime& rt);
    std::string ComputeWinnerUnlocked(const VolumeMinigameRuntime& rt) const;

    mutable std::mutex mtx_;
    std::unordered_map<uint32_t, VolumeMinigameRuntime> runtimes_;
};

} // namespace ProjectR::Creative
