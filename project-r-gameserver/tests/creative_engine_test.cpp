#include "../src/creative/CreativeMinigameController.hpp"

#include <cassert>
#include <cmath>
#include <iostream>

using namespace ProjectR::Creative;

namespace {
DeviceInstanceState MakeDevice(std::string actor_id,
                               uint32_t volume_id,
                               CreativeDeviceType type,
                               bool enabled,
                               bool visible_during_game,
                               CreativeVec3 location,
                               CreativeVec3 extents,
                               std::unordered_map<std::string, std::string> options) {
    DeviceInstanceState d{};
    d.actor_id = std::move(actor_id);
    d.volume_id = volume_id;
    d.type = type;
    d.enabled = enabled;
    d.visible_during_game = visible_during_game;
    d.location = location;
    d.extents = extents;
    d.options = std::move(options);
    return d;
}
} // namespace

int main() {
    // 1. Era event routing mode resolution across v7.00 -> v44.10+
    assert(DetermineEventRoutingMode("6.31") == CreativeEventRoutingMode::None);
    assert(DetermineEventRoutingMode("7.00") == CreativeEventRoutingMode::Channels);
    assert(DetermineEventRoutingMode("14.60") == CreativeEventRoutingMode::Channels);
    assert(DetermineEventRoutingMode("21.50") == CreativeEventRoutingMode::Channels);
    assert(DetermineEventRoutingMode("22.00") == CreativeEventRoutingMode::DirectBinding);
    assert(DetermineEventRoutingMode("31.40") == CreativeEventRoutingMode::DirectBinding);
    assert(DetermineEventRoutingMode("44.10") == CreativeEventRoutingMode::DirectBinding);

    // 2. Initialize Hub, 16 portals, editable volume & WID_CreativeTool grant
    auto& vm = CreativeVolumeManager::Instance();
    auto& phone = CreativePhoneHandler::Instance();
    auto& engine = CreativeDeviceEngine::Instance();
    auto& mg = CreativeMinigameController::Instance();
    vm.Reset();
    phone.Reset();
    engine.Reset();
    mg.Reset();

    assert(vm.InitializeCreativeSession("Playlist_PlaygroundV2", "44.10", "creator_01"));
    assert(vm.IsHubActivated());
    assert(vm.ListPortals().size() == 16);

    assert(vm.BindPortalToPlayerSlot(2, "creator_01", 3, "1111-2222-3333", "Athena_Creative_Meadow_01"));
    const uint32_t vol_id = 3; // portal 2 -> volume 3
    assert(vm.CanPlayerEditVolume(vol_id, "creator_01"));
    assert(!vm.CanPlayerEditVolume(vol_id, "squad_mate"));

    assert(vm.GrantEditAccess(vol_id, "creator_01", "squad_mate"));
    assert(vm.CanPlayerEditVolume(vol_id, "squad_mate"));

    assert(vm.TeleportPlayerThroughPortal("creator_01", 2));
    assert(vm.PlayerHasCreativePhone("creator_01"));

    // 3. Creative Flight + Phase toggles + Prop / Playset spawning + bounds & memory limits
    assert(phone.HandleDoubleJumpFlightToggle("creator_01", vol_id));
    assert(phone.GetMovementState("creator_01").is_flying);
    assert(phone.HandleTogglePhase("creator_01", vol_id, true));
    assert(phone.GetMovementState("creator_01").no_clip);

    const CreativeVec3 vol_center{75000.0, 0.0, 0.0}; // 25000 * volume_id(3)
    const auto out_of_bounds = phone.ServerSpawnCreativeProp(
        "creator_01", vol_id, "CP_Prop_Rock", "", {0.0, 0.0, 0.0}, {}, {1.0, 1.0, 1.0}, 25, true, 16);
    assert(!out_of_bounds.ok);
    assert(out_of_bounds.reason == "out_of_volume_bounds");

    const auto spawn_ok = phone.ServerSpawnCreativeProp(
        "creator_01", vol_id, "CP_Prop_Rock", "", vol_center, {}, {2.0, 2.0, 2.0}, 50, true, 16);
    assert(spawn_ok.ok);
    assert(vm.GetVolumeMemoryUsage(vol_id) == 50);

    const auto dup_ok = phone.ServerDuplicateActors("creator_01", vol_id, {spawn_ok.actor_id}, {64.0, 0.0, 0.0});
    assert(dup_ok.ok);
    assert(vm.GetVolumeMemoryUsage(vol_id) == 100);

    const auto move_ok = phone.ServerMoveActors("creator_01", vol_id, {dup_ok.actor_id}, {32.0, 0.0, 0.0}, {0.0, 45.0, 0.0}, 16);
    assert(move_ok.ok);

    const auto playset_ok = phone.ServerSpawnPlayset(
        "creator_01", vol_id, "PID_Tilted_ClockTower", "", vol_center, {}, 1200);
    assert(playset_ok.ok);
    assert(vm.GetVolumeMemoryUsage(vol_id) == 1300);

    assert(phone.ServerDeleteActors("creator_01", vol_id, {dup_ok.actor_id}).ok);
    assert(vm.GetVolumeMemoryUsage(vol_id) == 1250);

    // 4. Register interactive Creative 1.0 devices + Dual Event Routing
    engine.RegisterDevice(MakeDevice(
        "pad_1", vol_id, CreativeDeviceType::PlayerSpawnPad, true, false,
        {75000.0, 100.0, 200.0}, {100.0, 100.0, 100.0},
        {{"Team", "1"}, {"Priority", "1"}}));
    engine.RegisterDevice(MakeDevice(
        "checkpoint_1", vol_id, CreativeDeviceType::PlayerCheckpoint, true, true,
        {74800.0, 0.0, 0.0}, {120.0, 120.0, 120.0},
        {{"SaveInventory", "true"}}));
    engine.RegisterDevice(MakeDevice(
        "trig_1", vol_id, CreativeDeviceType::TriggerDevice, true, true,
        {75000.0, 0.0, 0.0}, {150.0, 150.0, 150.0},
        {{"Transmit_OnTriggered", "7"}}));
    engine.RegisterDevice(MakeDevice(
        "granter_1", vol_id, CreativeDeviceType::ItemGranter, true, false,
        {75100.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"Items", "WID_Shotgun_Standard_Athena_SR_Ore_T03"}}));
    engine.RegisterDevice(MakeDevice(
        "score_1", vol_id, CreativeDeviceType::ScoreManager, true, false,
        {75200.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"ScoreValue", "10"}, {"TargetScore", "10"}}));
    engine.RegisterDevice(MakeDevice(
        "vending_1", vol_id, CreativeDeviceType::VendingMachine, true, true,
        {75300.0, 0.0, 0.0}, {120.0, 120.0, 120.0},
        {{"Items", "WID_Assault_AutoHigh_Athena_SR_Ore_T03"}, {"Cost", "50"}, {"ResourceType", "Wood"}}));
    engine.RegisterDevice(MakeDevice(
        "tp_a", vol_id, CreativeDeviceType::Teleporter, true, true,
        {76000.0, 0.0, 0.0}, {80.0, 80.0, 120.0},
        {{"LinkGroup", "A"}, {"TargetGroup", "B"}}));
    engine.RegisterDevice(MakeDevice(
        "tp_b", vol_id, CreativeDeviceType::Teleporter, true, true,
        {78000.0, 500.0, 100.0}, {80.0, 80.0, 120.0},
        {{"LinkGroup", "B"}, {"TargetGroup", "C"}}));
    engine.RegisterDevice(MakeDevice(
        "sentry_1", vol_id, CreativeDeviceType::SentrySpawner, true, false,
        {76500.0, 0.0, 0.0}, {150.0, 150.0, 150.0},
        {{"Health", "100"}, {"Shield", "50"}, {"Weapon", "WID_Assault_Striker_Athena_SR_Ore_T03"}}));
    engine.RegisterDevice(MakeDevice(
        "timer_1", vol_id, CreativeDeviceType::TimerDevice, true, true,
        {75500.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"AutoStart", "true"}, {"Duration", "2.0"}}));
    engine.RegisterDevice(MakeDevice(
        "hud_1", vol_id, CreativeDeviceType::HudMessageDevice, true, false,
        {75600.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"Text", "Timer Completed!"}}));
    engine.RegisterDevice(MakeDevice(
        "barrier_1", vol_id, CreativeDeviceType::BarrierDevice, true, true,
        {79000.0, 0.0, 0.0}, {500.0, 500.0, 500.0}, {}));
    engine.RegisterDevice(MakeDevice(
        "mutator_1", vol_id, CreativeDeviceType::MutatorZone, true, false,
        {75000.0, 500.0, 0.0}, {300.0, 300.0, 300.0},
        {{"Gravity", "0.5"}, {"MovementSpeed", "1.4"}, {"HealthOnElim", "50"}}));
    engine.RegisterDevice(MakeDevice(
        "explosive_1", vol_id, CreativeDeviceType::ExplosiveDevice, true, true,
        {78100.0, 500.0, 100.0}, {100.0, 100.0, 100.0},
        {{"Health", "100"}, {"BlastRadius", "1500"}, {"PlayerDamage", "40"}}));
    engine.RegisterDevice(MakeDevice(
        "vehicle_1", vol_id, CreativeDeviceType::VehicleSpawner, true, true,
        {74000.0, 0.0, 0.0}, {150.0, 150.0, 150.0},
        {{"VehicleType", "ATK"}}));
    engine.RegisterDevice(MakeDevice(
        "class_1", vol_id, CreativeDeviceType::ClassDesignerSelector, true, true,
        {74200.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"ClassSlot", "2"}, {"MaxHealth", "150"}, {"Items", "WID_Sniper_Heavy_Athena_SR_Ore_T03"}}));
    engine.RegisterDevice(MakeDevice(
        "cond_btn_1", vol_id, CreativeDeviceType::ConditionalButton, true, true,
        {74300.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"KeyItem", "WID_Shotgun_Standard_Athena_SR_Ore_T03"}, {"ConsumeKeyItem", "true"}}));
    engine.RegisterDevice(MakeDevice(
        "rng_1", vol_id, CreativeDeviceType::RngDevice, true, false,
        {74400.0, 0.0, 0.0}, {100.0, 100.0, 100.0},
        {{"MinValue", "1"}, {"MaxValue", "10"}, {"WinningValue", "1"}}));

    // Ch1-Ch3 Channel Bus binding: Channel 7 -> GrantItem on granter_1
    engine.BindChannelReceiver(vol_id, 7, "granter_1", "GrantItem");
    // Ch3 S4-Ch7 Direct Event Binding
    engine.BindDirectEvent(vol_id, {"trig_1", "OnTriggered", "score_1", "Increment"});
    engine.BindDirectEvent(vol_id, {"timer_1", "OnSuccess", "hud_1", "Show"});
    engine.BindDirectEvent(vol_id, {"score_1", "OnScoreOutput", "vehicle_1", "Spawn"});

    // 5. Start AFortMinigame lifecycle
    assert(mg.StartMinigame(vol_id, {"creator_01"}));
    assert(mg.CurrentState(vol_id) == EFortMinigameState::InProgress);

    PlayerCreativeRuntimeState p_state{};
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(std::fabs(p_state.location.y - 100.0) < 1.0);

    // Trigger overlap fires Channel 7 (ItemGranter) AND Direct Event (ScoreManager -> VehicleSpawner)
    engine.NotifyPlayerOverlap(vol_id, "creator_01", {75000.0, 0.0, 0.0});
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(p_state.inventory_items.size() == 1);
    assert(p_state.inventory_items[0] == "WID_Shotgun_Standard_Athena_SR_Ore_T03");
    assert(p_state.score == 10);

    DeviceInstanceState veh_state{};
    assert(engine.GetDeviceState("vehicle_1", veh_state));
    assert(veh_state.spawned_vehicle_id == "ATK_vehicle_1");

    // Conditional button consumes shotgun key item
    assert(engine.InteractWithDevice("cond_btn_1", "creator_01"));
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(p_state.inventory_items.empty());

    // Vending machine purchase
    p_state.wood = 100;
    engine.UpsertPlayer(p_state);
    assert(engine.InteractWithDevice("vending_1", "creator_01"));
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(p_state.wood == 50);
    assert(p_state.inventory_items.size() == 1);

    // Class Designer & RNG & Barrier disable & Explosive damage
    assert(engine.InvokeDeviceFunction("class_1", "Activate", "creator_01"));
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(p_state.class_slot == 2);
    assert(std::fabs(p_state.max_health - 150.0) < 0.01);

    assert(engine.InvokeDeviceFunction("rng_1", "Activate", "creator_01"));
    DeviceInstanceState rng_state{};
    assert(engine.GetDeviceState("rng_1", rng_state));
    assert(rng_state.rng_last_roll >= 1 && rng_state.rng_last_roll <= 10);

    assert(engine.InvokeDeviceFunction("barrier_1", "Disable", "creator_01"));
    DeviceInstanceState bar_state{};
    assert(engine.GetDeviceState("barrier_1", bar_state));
    assert(!bar_state.enabled);

    // Teleporter A -> B, then detonate explosive nearby
    engine.NotifyPlayerOverlap(vol_id, "creator_01", {76000.0, 0.0, 0.0});
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(std::fabs(p_state.location.x - 78000.0) < 1.0);
    assert(engine.ApplyWeaponDamageToDevice("explosive_1", 120.0, "creator_01"));
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(p_state.shield < 100.0);

    // Timer completion triggers Direct Event Binding HUD message & Sentry ticks cleanly
    for (int i = 0; i < 25; ++i) {
        mg.TickMinigame(vol_id, 0.1);
    }
    assert(engine.GetPlayerState("creator_01", p_state));
    assert(p_state.active_hud_message == "Timer Completed!");

    // Record player-built structure during game, then EndGame() and verify full snapshot restore
    assert(mg.RecordPlayerBuiltStructure(vol_id, "build_wall_01"));
    assert(mg.EndGame(vol_id));
    assert(mg.CurrentState(vol_id) == EFortMinigameState::PreGame);
    assert(mg.ActiveTransientStructures(vol_id).empty());
    assert(vm.GetVolumeMemoryUsage(vol_id) == 1250);
    assert(vm.PlayerHasCreativePhone("creator_01"));

    // Verify barrier restored to pre-game enabled state
    assert(engine.GetDeviceState("barrier_1", bar_state));
    assert(bar_state.enabled);

    std::cout << "PASS: creative_engine_test (Creative 1.0 reflection, 16 portals, phone, dual routing, devices, AFortMinigame)\n";
    return 0;
}
