#include "ue5_reflection.hpp"
#include "src/commands/ChatCommandRouter.hpp"
#include "src/creative/CreativeMinigameController.hpp"
#include "src/creative/CreativeVolumeManager.hpp"
#include "src/portal/CreatorPreferences.hpp"
#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <string>

namespace {
std::string ReadEnvString(const char* key, const char* fallback = "") {
    char buf[256]{};
    const DWORD len = GetEnvironmentVariableA(key, buf, static_cast<DWORD>(sizeof(buf)));
    if (len > 0 && len < sizeof(buf)) {
        return std::string(buf, len);
    }
    return fallback ? std::string(fallback) : std::string();
}

uint32_t ReadEnvU32(const char* key, uint32_t fallback) {
    const std::string raw = ReadEnvString(key);
    if (raw.empty()) return fallback;
    const unsigned long val = std::strtoul(raw.c_str(), nullptr, 10);
    return val > 0 ? static_cast<uint32_t>(val) : fallback;
}

bool ReadEnvBool(const char* key, bool fallback) {
    const std::string raw = ReadEnvString(key);
    if (raw.empty()) return fallback;
    return raw == "1" || raw == "true" || raw == "TRUE" || raw == "yes";
}

ProjectR::Server::MatchConfig BuildConfigFromEnvironment() {
    ProjectR::Server::MatchConfig cfg;
    cfg.bind_host = ReadEnvString("PROJECTR_BIND_HOST", "127.0.0.1");
    cfg.udp_port = static_cast<uint16_t>(std::min<uint32_t>(ReadEnvU32("PROJECTR_UDP_PORT", 7777), 65535));
    cfg.tick_rate_hz = ReadEnvU32("PROJECTR_TICK_RATE", 60);
    cfg.playlist_id = ReadEnvString("PROJECTR_PLAYLIST", "Playlist_DefaultSolo");
    cfg.build_version = ReadEnvString("PROJECTR_BUILD_VERSION", "44.10");
    cfg.account_id = ReadEnvString("PROJECTR_ACCOUNT_ID", "ProjectR_OfflineUser");
    cfg.match_id = ReadEnvString("PROJECTR_MATCH_ID", "");
    cfg.bot_count = ReadEnvU32("PROJECTR_BOT_COUNT", 99);
    cfg.team_size = ReadEnvU32("PROJECTR_TEAM_SIZE", 1);
    cfg.auto_fill = ReadEnvBool("PROJECTR_AUTO_FILL", false);
    cfg.late_game = ReadEnvBool("PROJECTR_LATE_GAME", false);
    cfg.bubble_builds = ReadEnvBool("PROJECTR_BUBBLE_BUILDS", false);
    cfg.simple_building = ReadEnvBool("PROJECTR_SIMPLE_BUILDING", false);
    cfg.auto_reset_builds_1v1 = ReadEnvBool("PROJECTR_AUTO_RESET_BUILDS", false);
    return cfg;
}
} // namespace

extern "C" {

__declspec(dllexport) bool ProjectR_GS_Init(uint16_t udp_port, uint32_t tick_rate_hz) {
    auto cfg = BuildConfigFromEnvironment();
    if (udp_port) cfg.udp_port = udp_port;
    if (tick_rate_hz) cfg.tick_rate_hz = tick_rate_hz;
    return ProjectR::Server::GameModeManager::Instance().Start(cfg);
}

__declspec(dllexport) void ProjectR_GS_Shutdown() {
    ProjectR::Server::GameModeManager::Instance().Stop();
}

__declspec(dllexport) uint32_t ProjectR_GS_GetTickRate() {
    return ProjectR::Server::GameModeManager::Instance().TickRate();
}

__declspec(dllexport) void ProjectR_GS_SetPlaylist(const char* playlist_id) {
    if (playlist_id) {
        ProjectR::Server::GameModeManager::Instance().SetPlaylist(playlist_id);
    }
}

__declspec(dllexport) void ProjectR_GS_SetBuildVersion(const char* version) {
    if (version) {
        ProjectR::Server::GameModeManager::Instance().SetBuildVersion(version);
    }
}

__declspec(dllexport) void ProjectR_GS_SetBotCount(uint32_t count) {
    ProjectR::Server::BotManager::Instance().ConfigureBotFill(count);
}

__declspec(dllexport) void ProjectR_GS_SetLateGame(bool enabled) {
    ProjectR::Server::GameModeManager::Instance().SetLateGame(enabled);
}

__declspec(dllexport) void ProjectR_GS_SetBubbleBuilds(bool enabled) {
    ProjectR::Server::GameModeManager::Instance().SetBubbleBuilds(enabled);
}

__declspec(dllexport) void ProjectR_GS_SetSimpleBuilding(bool enabled) {
    ProjectR::Server::GameModeManager::Instance().SetSimpleBuilding(enabled);
}

__declspec(dllexport) void ProjectR_GS_SetTeamConfig(uint32_t team_size, bool auto_fill) {
    ProjectR::Server::GameModeManager::Instance().SetTeamConfig(team_size, auto_fill);
}

__declspec(dllexport) void ProjectR_GS_TriggerMatchEnd(bool victory, uint32_t eliminations, bool crown_win) {
    ProjectR::Server::GameModeManager::Instance().TriggerMatchEnd(victory, eliminations, crown_win);
}

__declspec(dllexport) bool ProjectR_GS_IsReplaySupported() {
    return ProjectR::UE5::ReflectionResolver::Instance().IsReplayDriverAvailable();
}

__declspec(dllexport) bool ProjectR_GS_AuthorizeAdmin(const char* secret) {
    return secret && ProjectR::Server::ServerShield::Instance().AuthorizeAdminSecret(secret);
}

__declspec(dllexport) bool ProjectR_GS_ApplyPortalSync() {
    const auto report = ProjectR::Portal::RefreshPortalSyncAndApply();
    return report.disable_marks_applied || report.classic_emote_wheel_applied ||
           report.victory_crowns_applied || report.ranked_rank_applied;
}

__declspec(dllexport) const char* ProjectR_GS_GetPortalSyncReportJson() {
    static thread_local std::string report_json;
    report_json = ProjectR::Portal::PortalSyncReportJson(ProjectR::Portal::RefreshPortalSyncAndApply());
    return report_json.c_str();
}

__declspec(dllexport) bool ProjectR_GS_Creative_StartMinigame(uint32_t volume_id, const char* host_account_id) {
    std::vector<std::string> players;
    if (host_account_id && *host_account_id) {
        players.emplace_back(host_account_id);
    }
    return ProjectR::Creative::CreativeMinigameController::Instance().StartMinigame(volume_id, players);
}

__declspec(dllexport) bool ProjectR_GS_Creative_EndMinigame(uint32_t volume_id) {
    return ProjectR::Creative::CreativeMinigameController::Instance().EndGame(volume_id);
}

__declspec(dllexport) uint32_t ProjectR_GS_Creative_GetVolumeMemory(uint32_t volume_id) {
    return ProjectR::Creative::CreativeVolumeManager::Instance().GetVolumeMemoryUsage(volume_id);
}

__declspec(dllexport) bool ProjectR_GS_HandleChatCommand(const char* account_id,
                                                        const char* command_line,
                                                        bool is_public_multiplayer,
                                                        bool is_admin,
                                                        bool allow_sandbox_cheats,
                                                        char* out_reply_buf,
                                                        uint32_t out_reply_cap) {
    if (!command_line) return false;
    ProjectR::Commands::SessionContext ctx;
    ctx.account_id = (account_id && *account_id) ? account_id : "ProjectR_OfflineUser";
    ctx.build_version = ProjectR::Server::GameModeManager::Instance().CurrentBuildVersion();
    ctx.is_public_multiplayer = is_public_multiplayer;
    ctx.is_admin = is_admin;
    ctx.allow_sandbox_cheats = allow_sandbox_cheats;
    ctx.is_stw_mode =
        (ProjectR::Server::GameModeManager::Instance().CurrentMode() == ProjectR::Server::GamePlaylistMode::SaveTheWorld);
    const auto res = ProjectR::Commands::ChatCommandRouter::Instance().Execute(ctx, command_line);
    if (out_reply_buf && out_reply_cap > 0) {
        const size_t copy_len = std::min<size_t>(res.reply.size(), static_cast<size_t>(out_reply_cap - 1));
        std::memcpy(out_reply_buf, res.reply.data(), copy_len);
        out_reply_buf[copy_len] = '\0';
    }
    return res.ok;
}

} // extern "C"

namespace {
DWORD WINAPI InitWorkerThread(LPVOID /*param*/) {
    auto cfg = BuildConfigFromEnvironment();
    ProjectR::Server::GameModeManager::Instance().Start(cfg);
    return 0;
}
} // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ul_reason_for_call, LPVOID /*lpReserved*/) {
    switch (ul_reason_for_call) {
    case DLL_PROCESS_ATTACH: {
        DisableThreadLibraryCalls(hModule);
        HANDLE th = CreateThread(nullptr, 0, InitWorkerThread, nullptr, 0, nullptr);
        if (th) {
            CloseHandle(th);
        }
        break;
    }
    case DLL_PROCESS_DETACH:
        ProjectR::Server::GameModeManager::Instance().Stop();
        break;
    default:
        break;
    }
    return TRUE;
}
