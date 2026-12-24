#pragma once

#include "CreativeReflection.hpp"
#include "CreativeVolumeManager.hpp"
#include "../../boss_vendor_ai.hpp"

#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace ProjectR::Creative {

enum class CreativeDeviceType : uint8_t {
    PlayerSpawnPad = 1,
    PlayerCheckpoint = 2,
    ItemSpawner = 3,
    ItemGranter = 4,
    VendingMachine = 5,
    BarrierDevice = 6,
    TriggerDevice = 7,
    MutatorZone = 8,
    DamageVolume = 9,
    Teleporter = 10,
    ExplosiveDevice = 11,
    SentrySpawner = 12,
    VehicleSpawner = 13,
    TimerDevice = 14,
    ScoreManager = 15,
    HudMessageDevice = 16,
    PopupDialogDevice = 17,
    BillboardDevice = 18,
    SequencerDevice = 19,
    RngDevice = 20,
    ConditionalButton = 21, // Switch / Button / Lock / Conditional Button
    ClassDesignerSelector = 22,
    TeamSettingsInventory = 23,
    CaptureAreaFlag = 24,   // Capture Area / Flag Spawner
    SkydiveMovement = 25,   // Skydive Volume / Movement Modulator
};

struct ChannelReceiverEntry {
    uint16_t channel = 0; // 1..300
    std::string target_actor_id;
    std::string target_function; // Enable, Disable, Trigger, Spawn, Open, Close, Activate, Reset
};

struct DirectEventEdge {
    std::string source_actor_id;
    std::string source_event;
    std::string target_actor_id;
    std::string target_function;
};

struct PlayerCreativeRuntimeState {
    std::string account_id;
    uint32_t team_index = 1;
    uint8_t class_slot = 0;
    int32_t score = 0;
    double health = 100.0;
    double max_health = 100.0;
    double shield = 100.0;
    double max_shield = 100.0;
    double gravity_scale = 1.0;
    double speed_multiplier = 1.0;
    double modifier_remaining_sec = 0.0;
    bool allow_building = true;
    bool allow_weapon_fire = true;
    uint32_t siphon_per_elim = 0;
    int32_t wood = 0;
    int32_t stone = 0;
    int32_t metal = 0;
    int32_t gold = 0;
    std::vector<std::string> inventory_items;
    std::vector<std::string> saved_checkpoint_items;
    CreativeVec3 checkpoint_location{};
    bool has_checkpoint = false;
    CreativeVec3 location{};
    CreativeVec3 velocity{};
    CreativeRot3 facing{};
    std::string active_hud_message;
    std::string active_popup_title;
    std::string active_popup_body;
    std::vector<std::string> active_popup_buttons;
    std::string carrying_flag_actor_id;
};

struct SentryRuntimeState {
    bool spawned = false;
    ProjectR::Ai::NpcBlackboard blackboard{};
    ProjectR::Ai::BtDecision last_decision{};
};

struct DeviceInstanceState {
    std::string actor_id;
    uint32_t volume_id = 0;
    CreativeDeviceType type = CreativeDeviceType::TriggerDevice;
    bool enabled = true;
    bool visible_during_game = true;
    CreativeVec3 location{};
    CreativeRot3 rotation{};
    CreativeVec3 extents{250.0, 250.0, 250.0};
    std::unordered_map<std::string, std::string> options;
    std::vector<std::string> transmitted_events;

    // Stateful device runtime fields
    uint32_t trigger_count = 0;
    double cooldown_remaining = 0.0;

    // ItemSpawner / Granter / VendingMachine
    std::vector<std::string> queued_items{"WID_Assault_AutoHigh_Athena_SR_Ore_T03"};
    size_t item_cursor = 0;
    int32_t resource_cost = 100;
    std::string resource_type = "Wood"; // Wood | Stone | Metal | Gold

    // TimerDevice
    bool timer_running = false;
    bool timer_paused = false;
    double timer_duration_sec = 30.0;
    double timer_elapsed_sec = 0.0;

    // Damage / Explosive / Barrier
    double damage_amount = 10.0;
    double damage_tick_accum = 0.0;
    double device_health = 200.0;
    bool exploded = false;

    // Teleporter
    char link_group = 'A';
    char target_group = 'B';

    // Sentry
    SentryRuntimeState sentry{};

    // VehicleSpawner
    std::string spawned_vehicle_id;
    std::string vehicle_type = "Quadcrasher";

    // Sequencer
    bool sequencer_active = false;
    double sequencer_progress = 0.0;
    double sequencer_speed = 400.0;

    // RNG
    int32_t rng_last_roll = 0;

    // Switch / CaptureArea / Flag
    bool switch_state = false;
    double capture_progress = 0.0;
    uint32_t capturing_team = 0;
    bool flag_at_base = true;
    std::string flag_carrier_id;

    // Billboard / HUD
    std::string display_text;

    ProjectR::UE5::UObject* native_actor = nullptr;
};

struct DeviceDispatchLogEntry {
    std::string actor_id;
    std::string action;
    std::string detail;
};

class CreativeDeviceEngine {
public:
    static constexpr uint16_t kMaxChannels = 300;
    static constexpr uint32_t kMaxRoutingDepth = 16;

    static CreativeDeviceEngine& Instance();

    void Reset();
    void SnapshotAndClearPreGameState(uint32_t volume_id);
    void RestoreVolumeDevicesSnapshot(uint32_t volume_id);

    // Register & configure devices
    bool RegisterDevice(const DeviceInstanceState& initial_state);
    bool ApplyPropertyOverrides(const std::string& actor_id,
                                const std::unordered_map<std::string, std::string>& overrides);
    bool SetCreativeOption(const std::string& actor_id, const std::string& key, const std::string& value);

    // Dual Event Routing (Channels 1..300 for Ch1-Ch3 & Direct Event Binding for Ch3 S4-Ch7)
    void BindChannelReceiver(uint32_t volume_id, uint16_t channel,
                             const std::string& target_actor_id,
                             const std::string& target_function);
    void BindDirectEvent(uint32_t volume_id, const DirectEventEdge& edge);
    void EmitDeviceEvent(const std::string& source_actor_id,
                         const std::string& source_event,
                         const std::string& instigator_account_id = "",
                         uint32_t recursion_depth = 0);
    void TransmitOnChannel(uint32_t volume_id, uint16_t channel,
                           const std::string& instigator_account_id = "",
                           uint32_t recursion_depth = 0);
    bool InvokeDeviceFunction(const std::string& actor_id,
                              const std::string& function_name,
                              const std::string& instigator_account_id = "",
                              uint32_t recursion_depth = 0);

    // Simulation & player interaction API for all 25 devices
    void UpsertPlayer(const PlayerCreativeRuntimeState& player);
    bool GetPlayerState(const std::string& account_id, PlayerCreativeRuntimeState& out_state) const;
    bool GetDeviceState(const std::string& actor_id, DeviceInstanceState& out_state) const;
    std::vector<DeviceInstanceState> ListVolumeDevices(uint32_t volume_id) const;
    std::vector<DeviceDispatchLogEntry> DrainDispatchLog();

    CreativeVec3 SelectSpawnLocationForPlayer(uint32_t volume_id, const std::string& account_id) const;
    void NotifyPlayerOverlap(uint32_t volume_id, const std::string& account_id, const CreativeVec3& pos);
    void NotifyPlayerExitOverlap(uint32_t volume_id, const std::string& account_id);
    bool InteractWithDevice(const std::string& actor_id, const std::string& account_id, uint32_t button_index = 0);
    bool ApplyWeaponDamageToDevice(const std::string& actor_id,
                                   double damage,
                                   const std::string& instigator_account_id = "");
    void ApplyEliminationRewards(uint32_t volume_id, const std::string& killer_account_id);
    void TickDevices(uint32_t volume_id, double delta_seconds, bool minigame_running);

private:
    CreativeDeviceEngine() = default;

    void InvokeFunctionUnlocked(const std::string& actor_id,
                                const std::string& function_name,
                                const std::string& instigator_account_id,
                                uint32_t recursion_depth);
    void EmitDeviceEventUnlocked(const std::string& source_actor_id,
                                 const std::string& source_event,
                                 const std::string& instigator_account_id,
                                 uint32_t recursion_depth);
    void TransmitOnChannelUnlocked(uint32_t volume_id, uint16_t channel,
                                   const std::string& instigator_account_id,
                                   uint32_t recursion_depth);
    void ApplySingleOptionUnlocked(DeviceInstanceState& dev,
                                   const std::string& key,
                                   const std::string& value);
    void GrantItemToPlayerUnlocked(PlayerCreativeRuntimeState& p, const std::string& item_id);

    mutable std::mutex mtx_;
    std::unordered_map<std::string, DeviceInstanceState> devices_;
    std::unordered_map<std::string, PlayerCreativeRuntimeState> players_;
    std::unordered_map<uint32_t, std::unordered_map<uint16_t, std::vector<ChannelReceiverEntry>>> channel_bus_;
    std::unordered_map<uint32_t, std::vector<DirectEventEdge>> direct_graph_;

    // PreGame snapshots for clean Reset/EndGame restore
    std::unordered_map<uint32_t, std::vector<DeviceInstanceState>> saved_device_snapshots_;
    std::unordered_map<uint32_t, std::unordered_map<uint16_t, std::vector<ChannelReceiverEntry>>> saved_channels_;
    std::unordered_map<uint32_t, std::vector<DirectEventEdge>> saved_direct_graph_;

    std::vector<DeviceDispatchLogEntry> dispatch_log_;
};

} // namespace ProjectR::Creative
