#include "CreatorPreferences.hpp"

#include <cstdlib>
#include <initializer_list>
#include <sstream>
#include <string>

#ifdef _WIN32
#include "../../ue5_reflection.hpp"
#include <cstring>
#include <windows.h>
#endif

namespace ProjectR::Portal {

namespace {

std::string EscapeJson(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (unsigned char c : input) {
        switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (c < 0x20) out.push_back(' ');
            else out.push_back(static_cast<char>(c));
            break;
        }
    }
    return out;
}

#ifdef _WIN32

using ProjectR::UE5::FString;
using ProjectR::UE5::ReflectionResolver;
using ProjectR::UE5::UObject;

struct RankParts {
    std::string tier;
    int placement = 0;
};

// "Unreal #1" -> tier "Unreal", placement 1. "Diamond II" -> tier "Diamond II", placement 0.
RankParts SplitRankedRank(const std::string& raw) {
    RankParts parts;
    const size_t hash = raw.find('#');
    const std::string tier = (hash == std::string::npos) ? raw : raw.substr(0, hash);
    parts.tier = TrimAscii(tier);
    if (hash != std::string::npos) {
        parts.placement = std::atoi(raw.c_str() + hash + 1);
    }
    if (parts.tier.empty()) parts.tier = "Unreal";
    if (parts.placement < 0) parts.placement = 0;
    return parts;
}

std::wstring WidenAscii(const std::string& s) {
    std::wstring out;
    out.reserve(s.size() + 1);
    for (unsigned char c : s) out.push_back(static_cast<wchar_t>(c));
    out.push_back(L'\0');
    return out;
}

// Non-owning view over our stack buffer. Only valid for the duration of the call.
FString MakeFStringView(std::wstring& storage) {
    FString view{};
    view.Data = storage.data();
    view.NumElements = static_cast<int32_t>(storage.size());
    view.MaxElements = static_cast<int32_t>(storage.size());
    return view;
}

template <typename T>
bool TryWriteProperty(const ReflectionResolver& ref,
                      UObject* obj,
                      std::initializer_list<const char*> names,
                      const T& value) {
    if (!obj) return false;
    for (const char* name : names) {
        if (ref.WritePropertyBytes(obj, name, &value, sizeof(T))) return true;
    }
    return false;
}

bool TryInvokeWithBool(const ReflectionResolver& ref,
                       UObject* obj,
                       std::initializer_list<const char*> names,
                       bool value) {
    if (!obj) return false;
    uint8_t param = value ? 1 : 0;
    for (const char* name : names) {
        if (ref.InvokeNamedFunction(obj, name, &param)) return true;
    }
    return false;
}

#endif // _WIN32

} // namespace

CreatorApplyReport ApplyPortalSync(const PortalSyncSettings& settings) {
    CreatorApplyReport report;
    report.settings = Sanitize(settings);

#ifndef _WIN32
    report.notes.push_back(
        "Reflection apply runs only in the Windows gameserver (ProjectR_GS.dll); toggles parsed OK.");
    return report;
#else
    auto& ref = ReflectionResolver::Instance();
    if (!ref.IsInitialized()) {
        report.notes.push_back("Reflection resolver is not initialized; portal sync deferred.");
        return report;
    }

    UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
    UObject* ps = nullptr;
    UObject* pawn = nullptr;
    if (pc) {
        (void)ref.ReadPropertyBytes(pc, "PlayerState", &ps, sizeof(ps));
        (void)ref.ReadPropertyBytes(pc, "Pawn", &pawn, sizeof(pawn));
    }
    if (!pc && !ps && !pawn) {
        report.notes.push_back("No local player objects found yet; portal sync deferred.");
        return report;
    }

    // 1. Victory Crowns -> crown counter on the player state / controller.
    uint32_t crowns = report.settings.victory_crowns;
    report.victory_crowns_applied =
        TryWriteProperty<uint32_t>(ref, ps, {"crown_wins", "victory_crowns", "CrownWins", "VictoryCrowns"}, crowns) ||
        TryWriteProperty<uint32_t>(ref, pc, {"victory_crowns", "VictoryCrowns", "crown_wins"}, crowns) ||
        ref.InvokeNamedFunction(pc, "SetVictoryCrowns", &crowns) ||
        ref.InvokeNamedFunction(ps, "SetVictoryCrowns", &crowns);
    report.notes.push_back(report.victory_crowns_applied
                               ? ("Victory Crowns applied: " + std::to_string(crowns))
                               : std::string("Victory Crowns not applied: no crown property or setter found."));

    // 2. Ranked tier -> placement counter (numeric) and tier text via FString params.
    const RankParts rank = SplitRankedRank(report.settings.ranked_rank);
    uint32_t placement = static_cast<uint32_t>(rank.placement);
    bool rank_applied =
        TryWriteProperty<uint32_t>(ref, ps, {"ranked_placement", "RankedPlacement", "ranked_position"}, placement);
    if (!rank_applied) {
        std::wstring tier_wide = WidenAscii(rank.tier);
        FString tier_view = MakeFStringView(tier_wide);
        rank_applied = ref.InvokeNamedFunction(ps, "SetRankedTier", &tier_view) ||
                       ref.InvokeNamedFunction(pc, "SetRankedTier", &tier_view) ||
                       ref.InvokeNamedFunction(ps, "SetRankedRank", &tier_view) ||
                       ref.InvokeNamedFunction(pc, "SetRankedRank", &tier_view);
    }
    report.ranked_rank_applied = rank_applied;
    report.notes.push_back(rank_applied
                               ? ("Ranked rank applied: " + report.settings.ranked_rank)
                               : std::string("Ranked rank not applied: no ranked rank property or setter found."));

    // 3. Classic emote wheel -> boolean preference on the local controller / player state.
    const bool classic = report.settings.classic_emote_wheel;
    const uint8_t classic_byte = classic ? 1 : 0;
    report.classic_emote_wheel_applied =
        TryWriteProperty<uint8_t>(ref, pc, {"bUseClassicEmoteWheel", "bClassicEmoteWheel", "bUseLegacyEmoteMenu"}, classic_byte) ||
        TryWriteProperty<uint8_t>(ref, ps, {"bUseClassicEmoteWheel", "bClassicEmoteWheel"}, classic_byte) ||
        TryInvokeWithBool(ref, pc, {"SetUseClassicEmoteWheel", "SetClassicEmoteWheel"}, classic);
    report.notes.push_back(report.classic_emote_wheel_applied
                               ? (std::string("Classic emote wheel applied: ") + (classic ? "on" : "off"))
                               : std::string("Classic emote wheel not applied: no emote wheel property or setter found."));

    // 4. Disable Marks -> hide player/developer marks (bShow*=false) when the toggle is on.
    const bool show_marks = !report.settings.disable_marks;
    const uint8_t show_byte = show_marks ? 1 : 0;
    report.disable_marks_applied =
        TryWriteProperty<uint8_t>(ref, pc, {"bShowPlayerMarks", "bShowMarks", "bShowDevMarks"}, show_byte) ||
        TryWriteProperty<uint8_t>(ref, ps, {"bShowPlayerMarks", "bShowMarks", "bShowDevMarks"}, show_byte) ||
        TryWriteProperty<uint8_t>(ref, pawn, {"bShowPlayerMarks", "bShowMarks", "bShowDevMarks"}, show_byte) ||
        TryInvokeWithBool(ref, pc, {"SetShowPlayerMarks", "SetShowMarks", "SetDevMarksVisible"}, show_marks);
    report.notes.push_back(report.disable_marks_applied
                               ? (std::string("Disable Marks applied: marks ") + (show_marks ? "shown" : "hidden"))
                               : std::string("Disable Marks not applied: no marks property or setter found."));

    return report;
#endif
}

CreatorApplyReport RefreshPortalSyncAndApply() {
    PortalSyncSettings settings = DefaultSettings();
    std::string source = "defaults";

#ifdef _WIN32
    bool loaded = false;
    if (const char* env_raw = std::getenv("PROJECTR_PORTAL_SYNC_JSON")) {
        PortalSyncSettings parsed;
        if (env_raw && *env_raw && ParsePortalSyncJson(env_raw, parsed)) {
            settings = parsed;
            source = "env";
            loaded = true;
        }
    }
    if (!loaded) {
        HMODULE hook = GetModuleHandleA("ProjectR_Hook.dll");
        if (hook) {
            FARPROC proc = GetProcAddress(hook, "ProjectR_Hook_GetPortalSyncJson");
            if (proc) {
                using GetJsonFn = const char* (*)();
                GetJsonFn fn = nullptr;
                static_assert(sizeof(fn) == sizeof(proc), "function pointer size mismatch");
                std::memcpy(&fn, &proc, sizeof(fn));
                const char* raw = fn ? fn() : nullptr;
                PortalSyncSettings parsed;
                if (raw && ParsePortalSyncJson(raw, parsed)) {
                    settings = parsed;
                    source = "hook";
                    loaded = true;
                }
            }
        }
    }
    if (!loaded) {
        const char* file_source = nullptr;
        settings = LoadPortalSyncFromEnvironmentOrVaultFile(std::string(), &file_source);
        if (file_source) source = file_source;
    }
#else
    const char* file_source = nullptr;
    settings = LoadPortalSyncFromEnvironmentOrVaultFile(std::string(), &file_source);
    if (file_source) source = file_source;
#endif

    CreatorApplyReport report = ApplyPortalSync(settings);
    report.source = source;
    return report;
}

std::string PortalSyncReportJson(const CreatorApplyReport& report) {
    std::ostringstream out;
    out << "{"
        << "\"source\":\"" << EscapeJson(report.source) << "\","
        << "\"settings\":" << PortalSyncToJson(report.settings) << ","
        << "\"applied\":{"
        << "\"disableMarks\":" << (report.disable_marks_applied ? "true" : "false") << ","
        << "\"classicEmoteWheel\":" << (report.classic_emote_wheel_applied ? "true" : "false") << ","
        << "\"victoryCrowns\":" << (report.victory_crowns_applied ? "true" : "false") << ","
        << "\"rankedRank\":" << (report.ranked_rank_applied ? "true" : "false")
        << "},\"notes\":[";
    for (size_t i = 0; i < report.notes.size(); ++i) {
        if (i > 0) out << ",";
        out << "\"" << EscapeJson(report.notes[i]) << "\"";
    }
    out << "]}";
    return out.str();
}

} // namespace ProjectR::Portal
