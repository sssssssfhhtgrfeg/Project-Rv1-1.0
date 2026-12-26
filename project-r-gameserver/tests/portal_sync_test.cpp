#include "src/portal/CreatorPreferences.hpp"
#include "src/portal/PortalSyncSettings.hpp"

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <string>

using namespace ProjectR::Portal;

namespace {

int g_failures = 0;

void Check(bool condition, const char* what) {
    if (!condition) {
        ++g_failures;
        std::cerr << "FAIL: " << what << "\n";
    }
}

void SetEnv(const char* key, const std::string& value) {
#ifdef _WIN32
    _putenv_s(key, value.c_str());
#else
    if (value.empty()) unsetenv(key);
    else setenv(key, value.c_str(), 1);
#endif
}

std::string TempVaultPath() {
#ifdef _WIN32
    const char* base = std::getenv("TEMP");
    std::string dir = base ? base : ".";
    return dir + "\\projectr_portal_sync_test_vault.json";
#else
    return "/tmp/projectr_portal_sync_test_vault.json";
#endif
}

void TestDefaults() {
    const auto d = DefaultSettings();
    Check(!d.disable_marks, "default disable_marks is false");
    Check(!d.classic_emote_wheel, "default classic_emote_wheel is false");
    Check(d.victory_crowns == 99, "default victory_crowns is 99");
    Check(d.ranked_rank == "Unreal #1", "default ranked_rank is Unreal #1");
}

void TestParseCamelCaseVaultJson() {
    const std::string raw = R"({
        "displayName": "ProjectR_Dev",
        "buildVersion": "44.10",
        "disableMarks": true,
        "classicEmoteWheel": true,
        "victoryCrowns": 12,
        "rankedRank": "Diamond II",
        "updatedAt": "2026-01-01"
    })";
    PortalSyncSettings s;
    Check(ParsePortalSyncJson(raw, s), "camelCase vault json parses");
    Check(s.disable_marks, "disableMarks read");
    Check(s.classic_emote_wheel, "classicEmoteWheel read");
    Check(s.victory_crowns == 12, "victoryCrowns read");
    Check(s.ranked_rank == "Diamond II", "rankedRank read");
}

void TestParseSnakeCaseClampAndSanitize() {
    const std::string raw =
        R"({"disable_marks": true, "victory_crowns": 5000000, "ranked_rank": "  Unreal \u0007#1  "})";
    PortalSyncSettings s;
    Check(ParsePortalSyncJson(raw, s), "snake_case json parses");
    Check(s.disable_marks, "disable_marks alias read");
    Check(!s.classic_emote_wheel, "missing classic toggle keeps default");
    Check(s.victory_crowns == 99999, "victory_crowns clamped to 99999");
    Check(s.ranked_rank == "Unreal #1", "control characters removed from ranked_rank");
}

void TestBlankRankFallsBack() {
    PortalSyncSettings s;
    Check(ParsePortalSyncJson(R"({"rankedRank": "   "})", s), "blank rank json parses");
    Check(s.ranked_rank == "Unreal #1", "blank ranked_rank falls back to Unreal #1");
}

void TestWrongTypesAndNestedKeysIgnored() {
    PortalSyncSettings s;
    Check(!ParsePortalSyncJson(
              R"({"disableMarks": "yes", "classicEmoteWheel": 1, "victoryCrowns": -3, "rankedRank": 42})",
              s),
          "wrong types are ignored");
    Check(!s.disable_marks && !s.classic_emote_wheel && s.victory_crowns == 99 &&
              s.ranked_rank == "Unreal #1",
          "defaults kept after wrong types");

    PortalSyncSettings nested;
    Check(!ParsePortalSyncJson(R"({"nested": {"disableMarks": true, "victoryCrowns": 3}})", nested),
          "nested keys are ignored");
    Check(!nested.disable_marks && nested.victory_crowns == 99, "nested keys do not change values");

    PortalSyncSettings value_only;
    Check(!ParsePortalSyncJson(R"({"displayName": "disableMarks", "note": "rankedRank"})", value_only),
          "string values that look like keys are ignored");
}

void TestJsonRoundTrip() {
    PortalSyncSettings original;
    original.disable_marks = true;
    original.classic_emote_wheel = true;
    original.victory_crowns = 7;
    original.ranked_rank = "Unreal \"#1\"";
    const std::string json = PortalSyncToJson(original);
    PortalSyncSettings parsed;
    Check(ParsePortalSyncJson(json, parsed), "serialized json parses back");
    Check(parsed.disable_marks && parsed.classic_emote_wheel, "booleans round trip");
    Check(parsed.victory_crowns == 7, "crowns round trip");
    Check(parsed.ranked_rank == "Unreal \"#1\"", "escaped ranked_rank round trips");
}

void TestEnvAndVaultFileSources() {
    const std::string vault_path = TempVaultPath();
    {
        std::ofstream file(vault_path, std::ios::binary | std::ios::trunc);
        file << R"({"disableMarks": true, "classicEmoteWheel": false, "victoryCrowns": 5, "rankedRank": "Elite"})";
    }
    SetEnv("PROJECTR_PORTAL_SYNC_JSON", "");
    SetEnv("PROJECTR_PORTAL_VAULT", vault_path);

    const char* source = nullptr;
    auto from_file = LoadPortalSyncFromEnvironmentOrVaultFile(std::string(), &source);
    Check(source && std::string(source) == "vaultFile", "vault file source reported");
    Check(from_file.disable_marks, "vault file disableMarks read");
    Check(from_file.victory_crowns == 5, "vault file victoryCrowns read");
    Check(from_file.ranked_rank == "Elite", "vault file rankedRank read");

    SetEnv("PROJECTR_PORTAL_SYNC_JSON", R"({"classicEmoteWheel": true, "victoryCrowns": 8})");
    const char* env_source = nullptr;
    auto from_env = LoadPortalSyncFromEnvironmentOrVaultFile(std::string(), &env_source);
    Check(env_source && std::string(env_source) == "env", "env source wins over vault file");
    Check(!from_env.disable_marks, "env json starts from defaults");
    Check(from_env.classic_emote_wheel, "env classicEmoteWheel read");
    Check(from_env.victory_crowns == 8, "env victoryCrowns read");

    SetEnv("PROJECTR_PORTAL_SYNC_JSON", "");
    SetEnv("PROJECTR_PORTAL_VAULT", "");
    std::remove(vault_path.c_str());

    const char* default_source = nullptr;
    auto fallback = LoadPortalSyncFromEnvironmentOrVaultFile(vault_path + ".missing", &default_source);
    Check(default_source && std::string(default_source) == "defaults", "missing file reports defaults");
    Check(fallback.victory_crowns == 99 && fallback.ranked_rank == "Unreal #1", "missing file uses defaults");
}

void TestRefreshAndReportJson() {
    const std::string vault_path = TempVaultPath();
    {
        std::ofstream file(vault_path, std::ios::binary | std::ios::trunc);
        file << R"({"disableMarks": true, "classicEmoteWheel": true, "victoryCrowns": 33, "rankedRank": "Champion"})";
    }
    SetEnv("PROJECTR_PORTAL_SYNC_JSON", "");
    SetEnv("PROJECTR_PORTAL_VAULT", vault_path);

    const auto report = RefreshPortalSyncAndApply();
    Check(report.source == "vaultFile", "refresh report keeps source");
    Check(report.settings.disable_marks && report.settings.classic_emote_wheel, "refresh parsed toggles");
    Check(report.settings.victory_crowns == 33, "refresh parsed crowns");
    Check(report.settings.ranked_rank == "Champion", "refresh parsed rank");
    Check(!report.notes.empty(), "host report has at least one note");

    const std::string json = PortalSyncReportJson(report);
    Check(json.find("\"source\":\"vaultFile\"") != std::string::npos, "report json has source");
    Check(json.find("\"disableMarks\":true") != std::string::npos, "report json has toggles");
    Check(json.find("\"victoryCrowns\":33") != std::string::npos, "report json has crowns");
    Check(json.find("\"rankedRank\":\"Champion\"") != std::string::npos, "report json has ranked rank");
    Check(json.find("\"applied\":{") != std::string::npos, "report json has applied flags");
    Check(json.find("\"notes\":[") != std::string::npos, "report json has notes");

    SetEnv("PROJECTR_PORTAL_VAULT", "");
    std::remove(vault_path.c_str());
}

} // namespace

int main() {
    TestDefaults();
    TestParseCamelCaseVaultJson();
    TestParseSnakeCaseClampAndSanitize();
    TestBlankRankFallsBack();
    TestWrongTypesAndNestedKeysIgnored();
    TestJsonRoundTrip();
    TestEnvAndVaultFileSources();
    TestRefreshAndReportJson();

    if (g_failures == 0) {
        std::cout << "portal_sync_test: all checks passed\n";
        return 0;
    }
    std::cerr << "portal_sync_test: " << g_failures << " check(s) failed\n";
    return 1;
}
