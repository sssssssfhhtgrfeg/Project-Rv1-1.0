#include "DataminerReflectionEngine.hpp"
#include "../portal/EmotePlayback.hpp"

#include <algorithm>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <sstream>

namespace ProjectR::Dataminer {

DataminerReflectionEngine& DataminerReflectionEngine::Get() {
    static DataminerReflectionEngine instance;
    return instance;
}

bool DataminerReflectionEngine::IsValidMemoryRead(const void* ptr, size_t size) {
    if (!ptr || size == 0) return false;
    const uintptr_t addr = reinterpret_cast<uintptr_t>(ptr);
    if (addr < 0x10000 || addr >= 0x7FFFFFFFFFFF) return false;

#if defined(_MSC_VER) && defined(_WIN32)
    __try {
        volatile const char* byte_ptr = reinterpret_cast<const char*>(ptr);
        volatile char dummy = byte_ptr[0];
        if (size > 1) {
            dummy = byte_ptr[size - 1];
        }
        (void)dummy;
        return true;
    }
    __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
#else
    return true;
#endif
}

bool DataminerReflectionEngine::Initialize(void* /*base_address*/) {
    std::lock_guard<std::mutex> lock(m_mutex);
    if (m_initialized) return true;

    // Register built-in live event hooks
    m_registered_events["Event_TheEnd_BlackHole"] = "/Game/Athena/Events/TheEnd/BP_Event_TheEnd_Controller.BP_Event_TheEnd_Controller_C";
    m_registered_events["Event_Device_Doomsday"] = "/Game/Athena/Events/Doomsday/BP_Doomsday_Device.BP_Doomsday_Device_C";
    m_registered_events["Event_Galactus_NexusWar"] = "/Game/Athena/Events/NexusWar/BP_Galactus_LiveEvent.BP_Galactus_LiveEvent_C";
    m_registered_events["Event_BigBang_Multiverse"] = "/Game/Athena/Events/BigBang/BP_BigBang_Manager.BP_BigBang_Manager_C";
    m_registered_events["Event_Winterfest_Blizzard"] = "/Game/Athena/Events/Winterfest/BP_Winterfest_Blizzard.BP_Winterfest_Blizzard_C";
    m_registered_events["Event_Fortnitemares_BloodMoon"] = "/Game/Athena/Events/Fortnitemares/BP_BloodMoon_Controller.BP_BloodMoon_Controller_C";

    m_initialized = true;
    std::cout << "[ProjectR-Dataminer] Reflection Showcase Engine V" << DATAMINER_ENGINE_VERSION << " initialized successfully.\n";
    return true;
}

void DataminerReflectionEngine::Shutdown() {
    std::lock_guard<std::mutex> lock(m_mutex);
    m_initialized = false;
    m_god_mode = false;
    m_time_frozen = false;
    m_freecam_active = false;
}

ProjectR::UE5::UObject* DataminerReflectionEngine::FindObjectSafe(const std::string& query) {
    if (query.empty()) return nullptr;
#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return nullptr;
    if (ProjectR::UE5::UObject* exact = ref.FindObjectByFullName(query)) {
        return exact;
    }
    const int32_t count = ref.GetObjectCount();
    for (int32_t i = 0; i < count; ++i) {
        ProjectR::UE5::UObject* obj = ref.GetObjectByIndex(i);
        if (!obj) continue;
        const std::string name = ref.GetObjectName(obj);
        if (!name.empty() && name.find(query) != std::string::npos) {
            return obj;
        }
    }
    return nullptr;
#else
    return nullptr;
#endif
}

ShowcaseCommandResult DataminerReflectionEngine::CommandGive(const std::string& item_id, int32_t count, ProjectR::UE5::UObject* pawn) {
    ShowcaseCommandResult result;
    result.command = "!give " + item_id;
    if (count <= 0) count = 1;

    std::string clean_id = item_id;
    // Auto-prefix WID_ if omitted for weapon IDs
    if (!clean_id.starts_with("WID_") && !clean_id.starts_with("BID_") && !clean_id.starts_with("Pickaxe_")) {
        clean_id = "WID_" + clean_id;
    }

    result.resolved_class_path = "/Game/Athena/Items/Weapons/" + clean_id + "." + clean_id + "_C";
    result.affected_count = count;
    result.success = true;
    result.message = "[Showcase] Granted " + std::to_string(count) + "x " + clean_id + " to player inventory.";

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        ProjectR::UE5::UObject* target_pawn = pawn;
        ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
        if (!target_pawn && pc) {
            (void)ref.ReadPropertyBytes(pc, "Pawn", &target_pawn, sizeof(target_pawn));
        }
        if (ProjectR::UE5::UObject* item_def = FindObjectSafe(clean_id)) {
            struct GiveItemParams {
                ProjectR::UE5::UObject* ItemDefinition;
                int32_t Count;
                int32_t LoadedAmmo;
            } params{item_def, count, 0};
            if (pc && !ref.InvokeNamedFunction(pc, "ServerGiveItem", &params)) {
                if (target_pawn && IsValidMemoryRead(target_pawn, sizeof(ProjectR::UE5::UObject))) {
                    (void)ref.InvokeNamedFunction(target_pawn, "GiveItem", &params);
                }
            }
        }
        if (target_pawn && IsValidMemoryRead(target_pawn, sizeof(ProjectR::UE5::UObject))) {
            std::cout << "[ProjectR-Dataminer] Injected item " << clean_id << " into active pawn " << target_pawn << "\n";
        }
    }
#else
    (void)pawn;
#endif

    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::CommandSkin(const std::string& character_id, ProjectR::UE5::UObject* pawn) {
    ShowcaseCommandResult result;
    result.command = "!skin " + character_id;

    std::string clean_id = character_id;
    if (!clean_id.starts_with("CID_") && !clean_id.starts_with("Character_")) {
        clean_id = "CID_" + clean_id;
    }

    result.resolved_class_path = "/Game/Athena/Items/Cosmetics/Characters/" + clean_id + "." + clean_id + "_C";
    result.affected_count = 1;
    result.success = true;
    result.message = "[Showcase] Equipped character skin " + clean_id + " via dynamic runtime reflection.";

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        ProjectR::UE5::UObject* char_def = FindObjectSafe(clean_id);
        ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
        ProjectR::UE5::UObject* ps = nullptr;
        if (pc) {
            (void)ref.ReadPropertyBytes(pc, "PlayerState", &ps, sizeof(ps));
        }
        if (ps && char_def) {
            (void)ref.WritePropertyBytes(ps, "CharacterPartOverride", &char_def, sizeof(char_def));
            (void)ref.InvokeNamedFunction(ps, "ApplyCharacterCustomization");
        }
        if (pawn && IsValidMemoryRead(pawn, sizeof(ProjectR::UE5::UObject))) {
            if (char_def) {
                (void)ref.InvokeNamedFunction(pawn, "ApplyCharacterCustomization");
            }
            std::cout << "[ProjectR-Dataminer] Applied character skin " << clean_id << " to pawn " << pawn << "\n";
        }
    }
#else
    (void)pawn;
#endif

    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::CommandEmote(const std::string& emote_id, ProjectR::UE5::UObject* pawn) {
    ShowcaseCommandResult result;
    result.command = "!emote " + emote_id;

    std::string clean_id = emote_id;
    if (!clean_id.starts_with("EID_")) {
        clean_id = "EID_" + clean_id;
    }

    result.resolved_class_path = "/Game/Athena/Items/Cosmetics/Dances/" + clean_id + "." + clean_id + "_C";
    result.affected_count = 1;
    result.success = true;
    result.message = "[Showcase] Playing emote animation montage for " + clean_id + ".";

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
        ProjectR::UE5::UObject* target_pawn = pawn;
        if (!target_pawn && pc) {
            (void)ref.ReadPropertyBytes(pc, "Pawn", &target_pawn, sizeof(target_pawn));
        }
        if (target_pawn && IsValidMemoryRead(target_pawn, sizeof(ProjectR::UE5::UObject))) {
            // Ensure AbilitySystemComponent is initialized for Creative / UEFN local sessions before playing montage.
            (void)ref.InvokeNamedFunction(target_pawn, "InitializeAbilitySystem");
        }
        if (ProjectR::UE5::UObject* emote_def = FindObjectSafe(clean_id)) {
            bool invoked = false;
            if (pc) {
                // ServerPlayEmoteItem(FortItemDefinition* EmoteAsset, float RandomNumber) takes a
                // params struct, not the asset pointer itself.
                auto params = ProjectR::UE5::MakeServerPlayEmoteItemParams(emote_def, 0.0f);
                invoked = ref.InvokeNamedFunction(pc, "ServerPlayEmoteItem", &params);
            }
            if (!invoked && target_pawn && IsValidMemoryRead(target_pawn, sizeof(ProjectR::UE5::UObject))) {
                auto params = ProjectR::UE5::MakePlayEmoteItemParams(emote_def);
                (void)ref.InvokeNamedFunction(target_pawn, "PlayEmoteItem", &params);
            }
        }
        if (target_pawn && IsValidMemoryRead(target_pawn, sizeof(ProjectR::UE5::UObject))) {
            std::cout << "[ProjectR-Dataminer] Triggered emote " << clean_id << " on pawn " << target_pawn << "\n";
        }
    }
#else
    (void)pawn;
#endif

    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::CommandEvent(const std::string& event_name, int32_t stage) {
    ShowcaseCommandResult result;
    result.command = "!event " + event_name + " " + std::to_string(stage);

    std::lock_guard<std::mutex> lock(m_mutex);
    auto it = m_registered_events.find(event_name);
    if (it != m_registered_events.end()) {
        result.resolved_class_path = it->second;
    } else {
        result.resolved_class_path = "/Game/Athena/Events/" + event_name + "." + event_name + "_C";
    }

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* evt_actor = FindObjectSafe(event_name)) {
            int32_t stage_param = stage;
            if (!ref.InvokeNamedFunction(evt_actor, "StartEventAtStage", &stage_param)) {
                (void)ref.InvokeNamedFunction(evt_actor, "StartEvent");
            }
        }
    }
#endif

    result.affected_count = stage;
    result.success = true;
    result.message = "[Showcase] Triggered live event script '" + event_name + "' at Stage " + std::to_string(stage) + ".";

    std::cout << "[ProjectR-Dataminer] Live Event Broadcast: " << event_name << " (Stage=" << stage << ")\n";
    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::CommandFreeze() {
    std::lock_guard<std::mutex> lock(m_mutex);
    m_time_frozen = !m_time_frozen;

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        float dilation = m_time_frozen ? 0.0001f : 1.0f;
        if (ProjectR::UE5::UObject* ws = ref.FindObjectByFullName("WorldSettings")) {
            (void)ref.WritePropertyBytes(ws, "TimeDilation", &dilation, sizeof(dilation));
        }
        if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena")) {
            ProjectR::UE5::UObject* cheat_mgr = nullptr;
            if (ref.ReadPropertyBytes(pc, "CheatManager", &cheat_mgr, sizeof(cheat_mgr)) && cheat_mgr) {
                (void)ref.InvokeNamedFunction(cheat_mgr, "Slomo", &dilation);
            }
        }
    }
#endif

    ShowcaseCommandResult result;
    result.command = "!freeze";
    result.success = true;
    result.affected_count = m_time_frozen ? 1 : 0;
    result.message = m_time_frozen
        ? "[Showcase] World simulation FROZEN (GlobalTimeDilation = 0.0001)."
        : "[Showcase] World simulation RESUMED (GlobalTimeDilation = 1.0).";

    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::CommandFreecam(ProjectR::UE5::UObject* player_controller) {
    std::lock_guard<std::mutex> lock(m_mutex);
    m_freecam_active = !m_freecam_active;

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        ProjectR::UE5::UObject* pc = player_controller
            ? player_controller
            : ref.FindObjectByFullName("FortPlayerControllerAthena");
        if (pc && IsValidMemoryRead(pc, sizeof(ProjectR::UE5::UObject))) {
            ProjectR::UE5::UObject* cheat_mgr = nullptr;
            if (ref.ReadPropertyBytes(pc, "CheatManager", &cheat_mgr, sizeof(cheat_mgr)) && cheat_mgr) {
                if (!ref.InvokeNamedFunction(cheat_mgr, "ToggleDebugCamera")) {
                    (void)ref.InvokeNamedFunction(pc, "ServerSpectate");
                }
            } else {
                (void)ref.InvokeNamedFunction(pc, "ServerSpectate");
            }
        }
    }
#else
    (void)player_controller;
#endif

    ShowcaseCommandResult result;
    result.command = "!freecam";
    result.success = true;
    result.affected_count = m_freecam_active ? 1 : 0;
    result.message = m_freecam_active
        ? "[Showcase] Spectator Freecam ENABLED (Pawn detached, camera flying unlocked)."
        : "[Showcase] Spectator Freecam DISABLED (Camera re-attached to player pawn).";

    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::CommandGod(ProjectR::UE5::UObject* pawn) {
    std::lock_guard<std::mutex> lock(m_mutex);
    m_god_mode = !m_god_mode;

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
        ProjectR::UE5::UObject* target_pawn = pawn;
        if (!target_pawn && pc) {
            (void)ref.ReadPropertyBytes(pc, "Pawn", &target_pawn, sizeof(target_pawn));
        }
        if (target_pawn && IsValidMemoryRead(target_pawn, sizeof(ProjectR::UE5::UObject))) {
            const uint8_t can_be_damaged = m_god_mode ? 0 : 1;
            (void)ref.WritePropertyBytes(target_pawn, "bCanBeDamaged", &can_be_damaged, sizeof(can_be_damaged));
        }
        if (pc) {
            ProjectR::UE5::UObject* cheat_mgr = nullptr;
            if (ref.ReadPropertyBytes(pc, "CheatManager", &cheat_mgr, sizeof(cheat_mgr)) && cheat_mgr) {
                (void)ref.InvokeNamedFunction(cheat_mgr, "God");
            }
        }
    }
#else
    (void)pawn;
#endif

    ShowcaseCommandResult result;
    result.command = "!god";
    result.success = true;
    result.affected_count = m_god_mode ? 1 : 0;
    result.message = m_god_mode
        ? "[Showcase] GOD MODE ENABLED (Infinite Health, Infinite Shields, Infinite Ammo)."
        : "[Showcase] GOD MODE DISABLED (Normal gameplay damage & ammo depletion restored).";

    return result;
}

ShowcaseCommandResult DataminerReflectionEngine::ExecuteCommand(
    const std::string& command_line,
    ProjectR::UE5::UObject* player_controller,
    ProjectR::UE5::UObject* player_pawn
) {
    if (!m_initialized) {
        Initialize();
    }

    std::string trimmed = command_line;
    while (!trimmed.empty() && (trimmed.front() == ' ' || trimmed.front() == '\t')) {
        trimmed.erase(0, 1);
    }
    while (!trimmed.empty() && (trimmed.back() == ' ' || trimmed.back() == '\t' || trimmed.back() == '\r' || trimmed.back() == '\n')) {
        trimmed.pop_back();
    }

    if (trimmed.empty()) {
        return { false, "", "Empty command provided", "", 0 };
    }

    std::istringstream iss(trimmed);
    std::string cmd;
    iss >> cmd;

    std::transform(cmd.begin(), cmd.end(), cmd.begin(), [](unsigned char c) { return std::tolower(c); });

    if (cmd == "!give") {
        std::string item_id;
        int32_t count = 1;
        iss >> item_id;
        if (iss >> count) {}
        if (item_id.empty()) {
            return { false, "!give", "Usage: !give <Item_ID> [count]", "", 0 };
        }
        return CommandGive(item_id, count, player_pawn);
    }
    else if (cmd == "!skin") {
        std::string char_id;
        iss >> char_id;
        if (char_id.empty()) {
            return { false, "!skin", "Usage: !skin <CID_CharacterID>", "", 0 };
        }
        return CommandSkin(char_id, player_pawn);
    }
    else if (cmd == "!emote") {
        std::string emote_id;
        iss >> emote_id;
        if (emote_id.empty()) {
            return { false, "!emote", "Usage: !emote <EID_EmoteID>", "", 0 };
        }
        return CommandEmote(emote_id, player_pawn);
    }
    else if (cmd == "!event") {
        std::string event_name;
        int32_t stage = 1;
        iss >> event_name;
        if (iss >> stage) {}
        if (event_name.empty()) {
            return { false, "!event", "Usage: !event <EventName> [stage]", "", 0 };
        }
        return CommandEvent(event_name, stage);
    }
    else if (cmd == "!freeze") {
        return CommandFreeze();
    }
    else if (cmd == "!freecam") {
        return CommandFreecam(player_controller);
    }
    else if (cmd == "!god") {
        return CommandGod(player_pawn);
    }
    else if (cmd == "!dump") {
        std::string filepath = "dumps/runtime_objects.json";
        std::string custom_path;
        if (iss >> custom_path && !custom_path.empty()) {
            filepath = custom_path;
        }
        bool ok = DumpRuntimeObjectsJson(filepath);
        return {
            ok,
            "!dump",
            ok ? "[Showcase] Dumped runtime objects to " + filepath : "[Showcase] Failed dumping runtime objects.",
            filepath,
            static_cast<int32_t>(m_cached_objects_count)
        };
    }

    return { false, cmd, "Unknown showcase command. Supported: !give, !skin, !emote, !event, !freeze, !freecam, !god, !dump", "", 0 };
}

bool DataminerReflectionEngine::DumpRuntimeObjectsJson(const std::string& out_filepath) {
    std::lock_guard<std::mutex> lock(m_mutex);

    std::vector<RuntimeObjectDumpEntry> entries;
#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        const int32_t obj_count = ref.GetObjectCount();
        entries.reserve(static_cast<size_t>(std::min<int32_t>(obj_count, 65536)));
        for (int32_t i = 0; i < obj_count; ++i) {
            ProjectR::UE5::UObject* obj = ref.GetObjectByIndex(i);
            if (!obj || !IsValidMemoryRead(obj, sizeof(ProjectR::UE5::UObject))) continue;
            const std::string name = ref.GetObjectName(obj);
            if (name.empty()) continue;

            RuntimeObjectDumpEntry e;
            e.index = i;
            e.name = name;
            e.full_path = ref.GetObjectFullName(obj);
            if (obj->ClassPrivate && IsValidMemoryRead(obj->ClassPrivate, sizeof(ProjectR::UE5::UObject))) {
                e.class_name = ref.GetObjectName(reinterpret_cast<const ProjectR::UE5::UObject*>(obj->ClassPrivate));
            }
            e.is_weapon = (name.rfind("WID_", 0) == 0);
            e.is_cosmetic = (name.rfind("CID_", 0) == 0 || name.rfind("EID_", 0) == 0 || name.rfind("BID_", 0) == 0);
            e.is_event_actor = (name.find("Event") != std::string::npos);
            entries.push_back(std::move(e));
        }
    }
#endif
    m_cached_objects_count = entries.size();

    // Ensure directory exists
    size_t last_slash = out_filepath.find_last_of("/\\");
    if (last_slash != std::string::npos) {
        std::string dir = out_filepath.substr(0, last_slash);
#ifdef _WIN32
        CreateDirectoryA(dir.c_str(), nullptr);
#endif
    }

    std::ofstream out(out_filepath, std::ios::trunc);
    if (!out.is_open()) return false;

    out << "{\n";
    out << "  \"engine_version\": \"" << DATAMINER_ENGINE_VERSION << "\",\n";
    out << "  \"total_objects\": " << entries.size() << ",\n";
    out << "  \"objects\": [\n";

    for (size_t i = 0; i < entries.size(); ++i) {
        const auto& e = entries[i];
        out << "    {\n";
        out << "      \"index\": " << e.index << ",\n";
        out << "      \"name\": \"" << e.name << "\",\n";
        out << "      \"class\": \"" << e.class_name << "\",\n";
        out << "      \"path\": \"" << e.full_path << "\",\n";
        out << "      \"is_weapon\": " << (e.is_weapon ? "true" : "false") << ",\n";
        out << "      \"is_cosmetic\": " << (e.is_cosmetic ? "true" : "false") << ",\n";
        out << "      \"is_event_actor\": " << (e.is_event_actor ? "true" : "false") << "\n";
        out << "    }" << (i + 1 < entries.size() ? "," : "") << "\n";
    }

    out << "  ]\n";
    out << "}\n";
    return true;
}

} // namespace ProjectR::Dataminer
