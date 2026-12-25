#pragma once

#include <cstddef>
#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include "../../ue5_reflection.hpp"
#else
#include "../../gameplay_data.hpp"
namespace ProjectR::UE5 {
struct UObject {
    void** VTable = nullptr;
    int32_t ObjectFlags = 0;
    int32_t InternalIndex = 0;
    void* ClassPrivate = nullptr;
    int32_t NameIndex = 0;
    int32_t NameNumber = 0;
    UObject* OuterPrivate = nullptr;
};
struct UStruct : public UObject {
    UStruct* SuperStruct = nullptr;
};
struct UClass : public UStruct {};
struct UFunction : public UStruct {
    uint32_t FunctionFlags = 0;
    uint16_t RepOffset = 0;
    uint8_t NumParms = 0;
    uint16_t ParmsSize = 0;
    void* ExecFunc = nullptr;
};
struct FVector {
    double X = 0.0;
    double Y = 0.0;
    double Z = 0.0;
};
struct FRotator {
    double Pitch = 0.0;
    double Yaw = 0.0;
    double Roll = 0.0;
};
} // namespace ProjectR::UE5
#endif

namespace ProjectR::Dataminer {

constexpr const char* DATAMINER_ENGINE_VERSION = "3.0.0";

struct ShowcaseCommandResult {
    bool success = false;
    std::string command;
    std::string message;
    std::string resolved_class_path;
    int32_t affected_count = 0;
};

struct RuntimeObjectDumpEntry {
    int32_t index = 0;
    std::string name;
    std::string class_name;
    std::string outer_name;
    std::string full_path;
    bool is_weapon = false;
    bool is_cosmetic = false;
    bool is_event_actor = false;
};

class DataminerReflectionEngine {
public:
    static DataminerReflectionEngine& Get();

    bool Initialize(void* base_address = nullptr);
    void Shutdown();

    // SEH-safe memory validation
    bool IsValidMemoryRead(const void* ptr, size_t size);

    // In-game showcase reflection commands
    ShowcaseCommandResult ExecuteCommand(
        const std::string& command_line,
        ProjectR::UE5::UObject* player_controller = nullptr,
        ProjectR::UE5::UObject* player_pawn = nullptr
    );

    // Specific sub-handlers
    ShowcaseCommandResult CommandGive(const std::string& item_id, int32_t count, ProjectR::UE5::UObject* pawn);
    ShowcaseCommandResult CommandSkin(const std::string& character_id, ProjectR::UE5::UObject* pawn);
    ShowcaseCommandResult CommandEmote(const std::string& emote_id, ProjectR::UE5::UObject* pawn);
    ShowcaseCommandResult CommandEvent(const std::string& event_name, int32_t stage);
    ShowcaseCommandResult CommandFreeze();
    ShowcaseCommandResult CommandFreecam(ProjectR::UE5::UObject* player_controller);
    ShowcaseCommandResult CommandGod(ProjectR::UE5::UObject* pawn);

    // Dump all runtime objects to dumps/runtime_objects.json
    bool DumpRuntimeObjectsJson(const std::string& out_filepath);

    // Status queries
    bool IsGodModeActive() const { return m_god_mode; }
    bool IsTimeFrozen() const { return m_time_frozen; }
    bool IsFreecamActive() const { return m_freecam_active; }
    size_t GetDiscoveredObjectCount() const { return m_cached_objects_count; }

private:
    DataminerReflectionEngine() = default;
    ~DataminerReflectionEngine() = default;

    std::mutex m_mutex;
    bool m_initialized = false;
    bool m_god_mode = false;
    bool m_time_frozen = false;
    bool m_freecam_active = false;
    size_t m_cached_objects_count = 0;
    std::unordered_map<std::string, std::string> m_registered_events;

    // Helper to find object by name or substring safely
    ProjectR::UE5::UObject* FindObjectSafe(const std::string& query);
};

} // namespace ProjectR::Dataminer
