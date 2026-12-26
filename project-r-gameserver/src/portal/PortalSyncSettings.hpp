#pragma once

#include <cstdint>
#include <string>

namespace ProjectR::Portal {

// The four creator toggles from the web portal (`portal_vault.json`).
// JSON keys: disableMarks, classicEmoteWheel, victoryCrowns, rankedRank.
struct PortalSyncSettings {
    bool disable_marks = false;
    bool classic_emote_wheel = false;
    uint32_t victory_crowns = 99;
    std::string ranked_rank = "Unreal #1";
};

PortalSyncSettings DefaultSettings();

std::string TrimAscii(const std::string& s);

// Removes control characters, trims, cuts to 32 characters and falls back to "Unreal #1".
std::string SanitizeRankedRank(const std::string& raw);

// Clamps crowns to 0..99999 and sanitizes the ranked rank.
PortalSyncSettings Sanitize(PortalSyncSettings settings);

// Parses the four toggles from a flat JSON object (camelCase or snake_case keys).
// Missing or mistyped keys keep their default value. Returns true if any key was read.
bool ParsePortalSyncJson(const std::string& json, PortalSyncSettings& out);

std::string PortalSyncToJson(const PortalSyncSettings& settings);

// Source order: PROJECTR_PORTAL_SYNC_JSON env -> vault file -> defaults.
// `vault_path` empty: PROJECTR_PORTAL_VAULT env, else ProjectR_Data/portal_vault.json.
// `out_source` (optional) receives "env", "vaultFile" or "defaults".
PortalSyncSettings LoadPortalSyncFromEnvironmentOrVaultFile(
    const std::string& vault_path = std::string(),
    const char** out_source = nullptr);

} // namespace ProjectR::Portal
