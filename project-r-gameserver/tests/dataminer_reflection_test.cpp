#include "../src/dataminer/DataminerReflectionEngine.hpp"
#include <cassert>
#include <iostream>

int main() {
    using namespace ProjectR::Dataminer;

    auto& engine = DataminerReflectionEngine::Get();
    bool init = engine.Initialize();
    assert(init);
    std::cout << "[TEST] DataminerReflectionEngine initialized successfully.\n";

    // Test !give
    auto give_res = engine.ExecuteCommand("!give WID_Assault_Quantum 2");
    assert(give_res.success);
    assert(give_res.affected_count == 2);
    std::cout << "[TEST] !give executed: " << give_res.message << "\n";

    // Test !skin
    auto skin_res = engine.ExecuteCommand("!skin CyberRenegade");
    assert(skin_res.success);
    assert(skin_res.resolved_class_path.find("CID_CyberRenegade") != std::string::npos);
    std::cout << "[TEST] !skin executed: " << skin_res.message << "\n";

    // Test !emote
    auto emote_res = engine.ExecuteCommand("!emote Floss");
    assert(emote_res.success);
    assert(emote_res.resolved_class_path.find("EID_Floss") != std::string::npos);
    std::cout << "[TEST] !emote executed: " << emote_res.message << "\n";

    // Test !freecam
    auto freecam_res = engine.ExecuteCommand("!freecam");
    assert(freecam_res.success);
    assert(engine.IsFreecamActive());
    engine.ExecuteCommand("!freecam");
    assert(!engine.IsFreecamActive());
    std::cout << "[TEST] !freecam toggled successfully.\n";

    // Test !event
    auto event_res = engine.ExecuteCommand("!event Event_TheEnd_BlackHole 3");
    assert(event_res.success);
    assert(event_res.affected_count == 3);
    std::cout << "[TEST] !event executed: " << event_res.message << "\n";

    // Test !freeze
    auto freeze_res = engine.ExecuteCommand("!freeze");
    assert(freeze_res.success);
    assert(engine.IsTimeFrozen());
    engine.ExecuteCommand("!freeze");
    assert(!engine.IsTimeFrozen());
    std::cout << "[TEST] !freeze toggled successfully.\n";

    // Test !god
    auto god_res = engine.ExecuteCommand("!god");
    assert(god_res.success);
    assert(engine.IsGodModeActive());
    engine.ExecuteCommand("!god");
    assert(!engine.IsGodModeActive());
    std::cout << "[TEST] !god toggled successfully.\n";

    // Test !dump
    auto dump_res = engine.ExecuteCommand("!dump /tmp/runtime_objects_test.json");
    assert(dump_res.success);
    std::cout << "[TEST] !dump executed: " << dump_res.message << "\n";

    std::cout << "\n=== All Dataminer Reflection Engine C++ tests passed! ===\n";
    return 0;
}
