#pragma once

#include "PortalSyncSettings.hpp"

#include <string>
#include <vector>

namespace ProjectR::Portal {

struct CreatorApplyReport {
    PortalSyncSettings settings;
    bool disable_marks_applied = false;
    bool classic_emote_wheel_applied = false;
    bool victory_crowns_applied = false;
    bool ranked_rank_applied = false;
    std::string source = "defaults"; // env | hook | vaultFile | defaults
    std::vector<std::string> notes;
};

// Applies the toggles through UE reflection. Inside the Windows gameserver this targets the
// local player controller / player state / pawn. It never touches remote live servers.
CreatorApplyReport ApplyPortalSync(const PortalSyncSettings& settings);

// Re-reads the toggles (env -> hook export -> vault file) and applies them.
CreatorApplyReport RefreshPortalSyncAndApply();

// JSON report: the four toggles, source, applied flags and notes.
std::string PortalSyncReportJson(const CreatorApplyReport& report);

} // namespace ProjectR::Portal
