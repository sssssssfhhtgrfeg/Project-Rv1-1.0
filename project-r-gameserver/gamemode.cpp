#include "ue5_reflection.hpp"
#include "src/commands/ChatCommandRouter.hpp"
#include "src/commands/McpLoadoutApplier.hpp"
#include "src/creative/CreativeMinigameController.hpp"
#include "src/creative/CreativeVolumeManager.hpp"
#include "src/portal/CreatorPreferences.hpp"
#include "infinite_royale.hpp"
#include "arena_1v1.hpp"
#include <winsock2.h>
#include <ws2tcpip.h>
#include <winhttp.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <mutex>
#include <sstream>
#include <thread>
#include <vector>

namespace ProjectR::Server {

namespace {
std::atomic<bool> g_running{false};
std::atomic<uint32_t> g_tick_rate{60};
std::atomic<uint64_t> g_tick_count{0};
std::atomic<int> g_phase{static_cast<int>(MatchPhase::WaitingForPlayers)};
std::atomic<double> g_storm_radius{18000.0};
std::atomic<uint32_t> g_storm_phase_idx{0};
std::atomic<bool> g_late_game{false};
std::atomic<bool> g_bubble_builds{false};
std::atomic<bool> g_simple_building{false};
std::atomic<bool> g_auto_reset_builds{false};
std::atomic<bool> g_reload_reboot_enabled{false};
std::atomic<uint32_t> g_team_size{1};
std::atomic<bool> g_auto_fill{false};
std::atomic<bool> g_loadout_applied{false};
std::atomic<bool> g_world_initialized{false};
std::atomic<bool> g_match_ended_posted{false};
std::atomic<uint32_t> g_arena_eliminations{0};

std::mutex g_cfg_mtx;
std::string g_playlist_id = "Playlist_DefaultSolo";
std::string g_build_version = "44.10";
std::string g_bind_host = "127.0.0.1";
std::string g_account_id = "ProjectR_OfflineUser";
std::string g_match_id;
std::vector<SpriteEntityState> g_active_sprites;

std::thread g_tick_thread;
SOCKET g_udp_socket = INVALID_SOCKET;

constexpr StormPhaseConfig kStandardStormPhases[9] = {
    {0, 18000.0, 45.0, 30.0, 1.0, false, false},
    {1, 13500.0, 45.0, 25.0, 1.0, false, false},
    {2,  9500.0, 40.0, 20.0, 2.0, false, false},
    {3,  6500.0, 35.0, 20.0, 2.0, false, true},
    {4,  4000.0, 30.0, 15.0, 5.0, false, true},
    {5,  2200.0, 30.0, 15.0, 5.0, true,  true},
    {6,  1100.0, 25.0, 10.0, 8.0, true,  true},
    {7,   500.0, 25.0, 10.0, 10.0, true, true},
    {8,   100.0, 20.0,  0.0, 10.0, true, true},
};

constexpr StormPhaseConfig kLateGameStormPhases[4] = {
    {5, 2400.0, 25.0, 10.0, 5.0, true, true},
    {6, 1200.0, 25.0, 10.0, 8.0, true, true},
    {7,  500.0, 20.0, 10.0, 10.0, true, true},
    {8,   80.0, 20.0,  0.0, 10.0, true, true},
};

static bool IsValidPrivateOrLoopbackIpv4(const std::string& ip) {
    if (ip == "127.0.0.1" || ip == "0.0.0.0") return true;
    in_addr addr{};
    if (inet_pton(AF_INET, ip.c_str(), &addr) != 1) return false;
    const uint32_t host = ntohl(addr.S_un.S_addr);
    const uint8_t a = static_cast<uint8_t>((host >> 24) & 0xFF);
    const uint8_t b = static_cast<uint8_t>((host >> 16) & 0xFF);
    return (a == 127) || (a == 10) || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
}

static GamePlaylistMode ClassifyPlaylist(const std::string& id) {
    if (id.find("Music_High") != std::string::npos || id.find("Music_Low") != std::string::npos ||
        id.find("Astronomical") != std::string::npos) {
        return GamePlaylistMode::LiveEventAstronomical;
    }
    if (id.find("Campaign") != std::string::npos || id.find("Twine") != std::string::npos ||
        id.find("Stonewood") != std::string::npos || id.find("Plankerton") != std::string::npos ||
        id.find("Canny") != std::string::npos || id.find("Outpost") != std::string::npos ||
        id.find("Ventures") != std::string::npos || id.find("Dungeon") != std::string::npos ||
        id.find("StormKing") != std::string::npos || id.find("MSK") != std::string::npos) {
        return GamePlaylistMode::SaveTheWorld;
    }
    if (id.find("NoBuild") != std::string::npos || id.find("ZeroBuild") != std::string::npos) {
        return GamePlaylistMode::ZeroBuild;
    }
    if (id.find("BlastBerry") != std::string::npos || id.find("Reload") != std::string::npos) {
        return GamePlaylistMode::Reload;
    }
    if (id.find("LateGame") != std::string::npos) {
        return GamePlaylistMode::LateGame;
    }
    if (id.find("Blitz") != std::string::npos) {
        return GamePlaylistMode::Blitz;
    }
    if (id.find("OG") != std::string::npos || id.find("Figment") != std::string::npos) {
        return GamePlaylistMode::OG;
    }
    if (id.find("Winterfest") != std::string::npos) {
        return GamePlaylistMode::Winterfest;
    }
    if (id.find("Fortnitemares") != std::string::npos || id.find("Halloween") != std::string::npos) {
        return GamePlaylistMode::Fortnitemares;
    }
    if (id.find("Papaya") != std::string::npos || id.find("PartyRoyale") != std::string::npos) {
        return GamePlaylistMode::PartyRoyale;
    }
    if (id.find("PlaygroundV2") != std::string::npos || id.find("Creative") != std::string::npos) {
        return GamePlaylistMode::Creative;
    }
    return GamePlaylistMode::BattleRoyale;
}

static uint32_t InferTeamSizeFromPlaylist(const std::string& id, uint32_t fallback) {
    if (id.find("Squad") != std::string::npos) return 4;
    if (id.find("Trio") != std::string::npos) return 3;
    if (id.find("Duo") != std::string::npos) return 2;
    if (id.find("Solo") != std::string::npos) return 1;
    return std::clamp<uint32_t>(fallback, 1, 4);
}

// Read the playlist the player picked in the in-game lobby from the local backend.
static std::string FetchBackendPlaylist() {
    HINTERNET session = WinHttpOpen(L"ProjectR-GameServer/44.10",
                                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS,
                                    0);
    if (!session) return {};
    WinHttpSetTimeouts(session, 300, 300, 400, 400);

    wchar_t host_buf[128] = L"127.0.0.1";
    const DWORD host_len = GetEnvironmentVariableW(L"PROJECTR_HOST", host_buf, 128);
    const wchar_t* target_host = (host_len > 0 && host_len < 128) ? host_buf : L"127.0.0.1";

    INTERNET_PORT target_port = 3551;
    char port_buf[16]{};
    const DWORD port_len = GetEnvironmentVariableA("PROJECTR_HTTP_PORT", port_buf, 16);
    if (port_len > 0 && port_len < 16) {
        const int parsed = std::atoi(port_buf);
        if (parsed > 0 && parsed <= 65535) target_port = static_cast<INTERNET_PORT>(parsed);
    }

    HINTERNET connect = WinHttpConnect(session, target_host, target_port, 0);
    if (!connect) {
        WinHttpCloseHandle(session);
        return {};
    }

    std::string playlist;
    HINTERNET request = WinHttpOpenRequest(connect, L"GET", L"/api/projectr/session/playlist", nullptr,
                                           WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0);
    if (request) {
        if (WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) &&
            WinHttpReceiveResponse(request, nullptr)) {
            std::string body;
            DWORD available = 0;
            while (body.size() < 4096 && WinHttpQueryDataAvailable(request, &available) && available > 0) {
                char buf[512];
                DWORD read = 0;
                const DWORD want = available < sizeof(buf) ? available : static_cast<DWORD>(sizeof(buf));
                if (!WinHttpReadData(request, buf, want, &read) || read == 0) break;
                body.append(buf, read);
            }
            const size_t key = body.find("\"playlistId\"");
            if (key != std::string::npos) {
                const size_t colon = body.find(':', key);
                const size_t first_quote = (colon == std::string::npos) ? std::string::npos : body.find('"', colon);
                const size_t end_quote = (first_quote == std::string::npos) ? std::string::npos : body.find('"', first_quote + 1);
                if (end_quote != std::string::npos && end_quote > first_quote + 1) {
                    playlist = body.substr(first_quote + 1, end_quote - first_quote - 1);
                }
            }
        }
        WinHttpCloseHandle(request);
    }
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);
    return playlist;
}

// Reconfigure the running session when the player picks another mode in the lobby.
static void ApplyLivePlaylist(const std::string& playlist_id) {
    auto& gm = GameModeManager::Instance();
    gm.SetPlaylist(playlist_id);
    const auto mode = gm.CurrentMode();
    const bool is_stw = (mode == GamePlaylistMode::SaveTheWorld);
    g_late_game.store(mode == GamePlaylistMode::LateGame);
    g_match_ended_posted.store(false);
    g_phase.store(static_cast<int>(is_stw ? MatchPhase::InMatch : MatchPhase::Warmup));

    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* game_mode = ref.FindObjectByFullName("FortGameModeAthena")) {
            const uint8_t team_size_val = static_cast<uint8_t>(gm.TeamSize());
            (void)ref.WritePropertyBytes(game_mode, "TeamSize", &team_size_val, sizeof(team_size_val));
            const uint8_t allow_building = gm.IsBuildingEnabled() ? 1 : 0;
            (void)ref.WritePropertyBytes(game_mode, "bAllowBuilding", &allow_building, sizeof(allow_building));
            const uint8_t overshield = gm.IsOvershieldEnabled() ? 1 : 0;
            (void)ref.WritePropertyBytes(game_mode, "bEnableOvershield", &overshield, sizeof(overshield));
            (void)ref.InvokeNamedFunction(game_mode, "OnRep_CurrentPlaylistInfo");
        }
        if (ProjectR::UE5::UObject* game_state = ref.FindObjectByFullName("FortGameStateAthena")) {
            const uint8_t reboot_enabled = (mode == GamePlaylistMode::Reload) ? 1 : 0;
            (void)ref.WritePropertyBytes(game_state, "bResurrectionEnabled", &reboot_enabled, sizeof(reboot_enabled));
            (void)ref.InvokeNamedFunction(game_state, "OnRep_GamePhase");
        }
    }

    BotManager::Instance().ClearAll();
    StwManager::Instance().Reset();
    if (is_stw) {
        StwManager::Instance().ConfigureMission(playlist_id, 140);
    } else {
        BotManager::Instance().SpawnBotsForMatch(g_late_game.load(), false);
        BotManager::Instance().SpawnHireableNpcAndBosses(ref.Capabilities());
    }
    if (mode == GamePlaylistMode::Creative) {
        (void)ProjectR::Creative::CreativeVolumeManager::Instance().InitializeCreativeSession(
            playlist_id, gm.CurrentBuildVersion(), gm.ActiveAccountId());
    }
}
} // namespace

GameModeManager& GameModeManager::Instance() {
    static GameModeManager inst;
    return inst;
}

bool GameModeManager::Start(uint16_t udp_port, uint32_t tick_rate_hz) {
    MatchConfig cfg;
    cfg.udp_port = udp_port ? udp_port : 7777;
    cfg.tick_rate_hz = tick_rate_hz ? tick_rate_hz : 60;
    {
        std::lock_guard<std::mutex> lock(g_cfg_mtx);
        cfg.playlist_id = g_playlist_id;
        cfg.build_version = g_build_version;
        cfg.bind_host = g_bind_host;
        cfg.account_id = g_account_id;
        cfg.match_id = g_match_id;
    }
    cfg.late_game = g_late_game.load();
    cfg.bubble_builds = g_bubble_builds.load();
    cfg.simple_building = g_simple_building.load();
    cfg.auto_reset_builds_1v1 = g_auto_reset_builds.load();
    cfg.team_size = g_team_size.load();
    cfg.auto_fill = g_auto_fill.load();
    return Start(cfg);
}

bool GameModeManager::Start(const MatchConfig& cfg) {
    if (g_running.exchange(true)) {
        return true;
    }

    const uint32_t hz = std::clamp<uint32_t>(cfg.tick_rate_hz ? cfg.tick_rate_hz : 60, 20, 120);
    g_tick_rate.store(hz);
    g_late_game.store(cfg.late_game || ClassifyPlaylist(cfg.playlist_id) == GamePlaylistMode::LateGame);
    g_bubble_builds.store(cfg.bubble_builds);
    g_simple_building.store(cfg.simple_building);
    g_auto_reset_builds.store(cfg.auto_reset_builds_1v1);
    g_team_size.store(InferTeamSizeFromPlaylist(cfg.playlist_id, cfg.team_size));
    g_auto_fill.store(cfg.auto_fill);
    g_loadout_applied.store(false);
    g_world_initialized.store(false);
    g_match_ended_posted.store(false);

    {
        std::lock_guard<std::mutex> lock(g_cfg_mtx);
        g_playlist_id = cfg.playlist_id.empty() ? "Playlist_DefaultSolo" : cfg.playlist_id;
        g_build_version = cfg.build_version.empty() ? "44.10" : cfg.build_version;
        g_bind_host = IsValidPrivateOrLoopbackIpv4(cfg.bind_host) ? cfg.bind_host : "127.0.0.1";
        g_account_id = cfg.account_id.empty() ? "ProjectR_OfflineUser" : cfg.account_id;
        g_match_id = cfg.match_id;
        g_active_sprites.clear();
    }

    // Follow the mode picked in the in-game lobby (the backend stores the last selection).
    const std::string backend_playlist = FetchBackendPlaylist();
    if (!backend_playlist.empty()) {
        std::lock_guard<std::mutex> lock(g_cfg_mtx);
        if (backend_playlist != g_playlist_id) {
            g_playlist_id = backend_playlist;
            g_team_size.store(InferTeamSizeFromPlaylist(backend_playlist, g_team_size.load()));
            g_late_game.store(ClassifyPlaylist(backend_playlist) == GamePlaylistMode::LateGame);
        }
    }

    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) == 0) {
        g_udp_socket = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        if (g_udp_socket != INVALID_SOCKET) {
            sockaddr_in addr{};
            addr.sin_family = AF_INET;
            addr.sin_port = htons(cfg.udp_port ? cfg.udp_port : 7777);
            std::string bind_ip;
            {
                std::lock_guard<std::mutex> lock(g_cfg_mtx);
                bind_ip = g_bind_host;
            }
            if (inet_pton(AF_INET, bind_ip.c_str(), &addr.sin_addr) != 1) {
                inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);
            }
            u_long non_blocking = 1;
            ioctlsocket(g_udp_socket, FIONBIO, &non_blocking);
            if (bind(g_udp_socket, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
                closesocket(g_udp_socket);
                g_udp_socket = INVALID_SOCKET;
            }
        }
    }

    auto& reflection = ProjectR::UE5::ReflectionResolver::Instance();
    const std::string ver = CurrentBuildVersion();
    reflection.InitializeRuntime(ver);
    reflection.WriteRuntimeDiagnosticsJson("runtime_diagnostics.json");

    const auto mode = CurrentMode();
    const bool is_stw = (mode == GamePlaylistMode::SaveTheWorld);
    g_reload_reboot_enabled.store(mode == GamePlaylistMode::Reload);

    if (g_late_game.load() && !is_stw) {
        g_phase.store(static_cast<int>(MatchPhase::BusDrop));
        g_storm_radius.store(kLateGameStormPhases[0].target_radius);
        g_storm_phase_idx.store(kLateGameStormPhases[0].phase_index);
        BotManager::Instance().ConfigureBotFill(99);
    } else {
        g_phase.store(static_cast<int>(MatchPhase::Warmup));
        g_storm_radius.store(kStandardStormPhases[0].target_radius);
        g_storm_phase_idx.store(0);
        BotManager::Instance().ConfigureBotFill(cfg.bot_count);
    }

    InitializeMatchWorld(reflection.Capabilities());

    // Apply the four portal toggles (Disable Marks, Classic Emote Wheel, Victory Crowns,
    // Ranked Rank) to the local offline / Creative session.
    (void)ProjectR::Portal::RefreshPortalSyncAndApply();

    if (is_stw) {
        StwManager::Instance().ConfigureMission(CurrentPlaylist(), 140);
    } else {
        StwManager::Instance().Reset();
        BotManager::Instance().SpawnBotsForMatch(g_late_game.load(), false);
        BotManager::Instance().SpawnHireableNpcAndBosses(reflection.Capabilities());
    }

    // Notify backend voice room registration for party/squad voice chat.
    if (!cfg.match_id.empty()) {
        (void)RewardReporter::Instance().PostVoiceRoomNotify(cfg.match_id, cfg.account_id);
    }

    g_tick_thread = std::thread([this]() { TickLoop(); });
    return true;
}

void GameModeManager::Stop() {
    if (!g_running.exchange(false)) return;
    if (g_tick_thread.joinable()) {
        g_tick_thread.join();
    }
    PerformPostMatchCleanup();
    if (g_udp_socket != INVALID_SOCKET) {
        closesocket(g_udp_socket);
        g_udp_socket = INVALID_SOCKET;
        WSACleanup();
    }
}

void GameModeManager::SetPlaylist(const std::string& playlist_id) {
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    g_playlist_id = playlist_id;
    g_team_size.store(InferTeamSizeFromPlaylist(playlist_id, g_team_size.load()));
    g_reload_reboot_enabled.store(ClassifyPlaylist(playlist_id) == GamePlaylistMode::Reload);
}

void GameModeManager::SetBuildVersion(const std::string& version) {
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    g_build_version = version;
}

void GameModeManager::SetLateGame(bool enabled) { g_late_game.store(enabled); }
void GameModeManager::SetBubbleBuilds(bool enabled) { g_bubble_builds.store(enabled); }
void GameModeManager::SetSimpleBuilding(bool enabled) { g_simple_building.store(enabled); }
void GameModeManager::SetAutoResetBuilds1v1(bool enabled) { g_auto_reset_builds.store(enabled); }
void GameModeManager::SetTeamConfig(uint32_t team_size, bool auto_fill) {
    g_team_size.store(std::clamp<uint32_t>(team_size, 1, 4));
    g_auto_fill.store(auto_fill);
}

std::string GameModeManager::CurrentBuildVersion() const {
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    return g_build_version;
}
std::string GameModeManager::CurrentPlaylist() const {
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    return g_playlist_id;
}
std::string GameModeManager::ActiveMatchId() const {
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    return g_match_id;
}
std::string GameModeManager::ActiveAccountId() const {
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    return g_account_id;
}

GamePlaylistMode GameModeManager::CurrentMode() const { return ClassifyPlaylist(CurrentPlaylist()); }
MatchPhase GameModeManager::CurrentPhase() const { return static_cast<MatchPhase>(g_phase.load()); }
double GameModeManager::StormRadius() const { return g_storm_radius.load(); }
uint32_t GameModeManager::StormPhaseIndex() const { return g_storm_phase_idx.load(); }
uint32_t GameModeManager::TickRate() const { return g_tick_rate.load(); }
uint64_t GameModeManager::TickCount() const { return g_tick_count.load(); }
bool GameModeManager::IsLateGame() const { return g_late_game.load(); }
bool GameModeManager::IsBubbleBuilds() const { return g_bubble_builds.load(); }
bool GameModeManager::IsSimpleBuilding() const { return g_simple_building.load(); }
bool GameModeManager::IsReloadRebootEnabled() const { return g_reload_reboot_enabled.load(); }
bool GameModeManager::IsBuildingEnabled() const {
    return CurrentMode() != GamePlaylistMode::ZeroBuild;
}
bool GameModeManager::IsOvershieldEnabled() const {
    return CurrentMode() == GamePlaylistMode::ZeroBuild &&
           ProjectR::UE5::ReflectionResolver::Instance().Capabilities().supports_overshield;
}
uint32_t GameModeManager::TeamSize() const { return g_team_size.load(); }

uint32_t GameModeManager::AssignTeamForPlayer(uint32_t player_index) const {
    const uint32_t size = g_team_size.load();
    return (size <= 1) ? (player_index + 1) : ((player_index / size) + 1);
}

void GameModeManager::InitializeMatchWorld(const ProjectR::UE5::EraCapabilities& caps) {
    if (g_world_initialized.exchange(true)) return;
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return;

    // Bind active GameMode & GameState safely through UE reflection.
    ProjectR::UE5::UObject* game_mode = ref.FindObjectByFullName("FortGameModeAthena");
    ProjectR::UE5::UObject* game_state = ref.FindObjectByFullName("FortGameStateAthena");
    const auto mode = CurrentMode();

    if (game_mode) {
        const uint8_t team_size_val = static_cast<uint8_t>(g_team_size.load());
        (void)ref.WritePropertyBytes(game_mode, "TeamSize", &team_size_val, sizeof(team_size_val));
        const uint8_t allow_building = IsBuildingEnabled() ? 1 : 0;
        (void)ref.WritePropertyBytes(game_mode, "bAllowBuilding", &allow_building, sizeof(allow_building));
        const uint8_t bubble = g_bubble_builds.load() ? 1 : 0;
        (void)ref.WritePropertyBytes(game_mode, "bUseBubbleBuilds", &bubble, sizeof(bubble));
        if (caps.supports_simple_building) {
            const uint8_t simple = g_simple_building.load() ? 1 : 0;
            (void)ref.WritePropertyBytes(game_mode, "bEnableSimpleBuilding", &simple, sizeof(simple));
        }
        if (caps.supports_dbno_self_revive) {
            const uint8_t self_revive = (g_team_size.load() >= 1) ? 1 : 0;
            (void)ref.WritePropertyBytes(game_mode, "bAllowDBNOSelfRevive", &self_revive, sizeof(self_revive));
        }
        if (g_late_game.load()) {
            const uint8_t siphon = 1;
            (void)ref.WritePropertyBytes(game_mode, "bSiphonEnabled", &siphon, sizeof(siphon));
        }
        if (mode == GamePlaylistMode::ZeroBuild && caps.supports_overshield) {
            const uint8_t overshield = 1;
            (void)ref.WritePropertyBytes(game_mode, "bEnableOvershield", &overshield, sizeof(overshield));
        }
        if (mode == GamePlaylistMode::LiveEventAstronomical && caps.supports_live_events_s12) {
            (void)ref.InvokeNamedFunction(game_mode, "StartEventSequence");
        }
        if (mode == GamePlaylistMode::Winterfest) {
            const uint8_t winter = 1;
            (void)ref.WritePropertyBytes(game_mode, "bWinterfestActive", &winter, sizeof(winter));
        }
        if (mode == GamePlaylistMode::Fortnitemares) {
            const uint8_t spooky = 1;
            (void)ref.WritePropertyBytes(game_mode, "bFortnitemaresActive", &spooky, sizeof(spooky));
        }
        // Trigger server-side loot/safe-zone initialization where present.
        (void)ref.InvokeNamedFunction(game_mode, "OnRep_CurrentPlaylistInfo");
    }

    if (game_state) {
        const uint8_t reboot_enabled = (mode == GamePlaylistMode::Reload) ? 1 : 0;
        (void)ref.WritePropertyBytes(game_state, "bResurrectionEnabled", &reboot_enabled, sizeof(reboot_enabled));
        const uint8_t auto_reset = g_auto_reset_builds.load() ? 1 : 0;
        (void)ref.WritePropertyBytes(game_state, "bAutoResetBuilds1v1", &auto_reset, sizeof(auto_reset));
        (void)ref.InvokeNamedFunction(game_state, "OnRep_GamePhase");
    }

    if (mode == GamePlaylistMode::Creative) {
        (void)ProjectR::Creative::CreativeVolumeManager::Instance().InitializeCreativeSession(
            CurrentPlaylist(), CurrentBuildVersion(), ActiveAccountId());
    }

    PopulateEraLootAndShrines(caps);
    ApplyReplicationOptimizations(BotManager::Instance().ActiveBotCount() + 1);
}

void GameModeManager::EnsurePlayersPossessedAndLoadoutApplied(const ProjectR::UE5::EraCapabilities& caps) {
    if (g_loadout_applied.load()) return;
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return;

    ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
    if (!pc) return;

    // Confirm PlayerController possesses pawn and AbilitySystemComponent initializes before Warmup ends.
    ProjectR::UE5::UObject* pawn = nullptr;
    (void)ref.ReadPropertyBytes(pc, "Pawn", &pawn, sizeof(pawn));
    if (!pawn) {
        (void)ref.InvokeNamedFunction(pc, "ServerRestartPlayer");
        (void)ref.ReadPropertyBytes(pc, "Pawn", &pawn, sizeof(pawn));
    }

    ProjectR::UE5::UObject* ps = nullptr;
    (void)ref.ReadPropertyBytes(pc, "PlayerState", &ps, sizeof(ps));
    if (ps) {
        const uint8_t team_id = static_cast<uint8_t>(AssignTeamForPlayer(0));
        (void)ref.WritePropertyBytes(ps, "TeamIndex", &team_id, sizeof(uint8_t));

        const auto active_loadout =
            ProjectR::Commands::McpLoadoutApplier::Instance().GetActiveLoadout(ActiveAccountId());
        ProjectR::UE5::LoadoutSlotRequest loadout;
        loadout.character_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.character_id);
        loadout.backpack_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.backpack_id);
        loadout.pickaxe_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.pickaxe_id);
        loadout.glider_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.glider_id);
        loadout.contrail_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.contrail_id);
        loadout.wrap_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.wrap_id);
        loadout.kicks_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.kicks_id);
        loadout.sidekick_id =
            ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(active_loadout.sidekick_id);
        for (const auto& e : active_loadout.emotes) {
            if (!e.empty()) {
                loadout.emotes.push_back(ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(e));
            }
        }
        for (const auto& jt : active_loadout.jam_tracks) {
            if (!jt.empty()) {
                loadout.jam_tracks.push_back(ProjectR::Commands::McpLoadoutApplier::ExtractBareTemplateId(jt));
            }
        }
        (void)ProjectR::UE5::McpLoadoutApplier::ApplyToPlayerState(ps, loadout, caps);

        if (pawn) {
            (void)ref.InvokeNamedFunction(pawn, "InitializeAbilitySystem");
        }
        // Re-apply the portal toggles once the local player state and pawn exist.
        (void)ProjectR::Portal::RefreshPortalSyncAndApply();
        // Infinite Royale handoff: apply saved Infinite aura/status/loot on drop.
        (void)InfiniteRoyaleManager::Instance().RefreshState();
        (void)InfiniteRoyaleManager::Instance().ApplyInfiniteState(caps);
        g_loadout_applied.store(true);
    }
}

void GameModeManager::PopulateEraLootAndShrines(const ProjectR::UE5::EraCapabilities& caps) {
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return;

    // Invoke real container loot population on supported builds (chests, ammo boxes, floor loot, llamas).
    ProjectR::UE5::UObject* game_mode = ref.FindObjectByFullName("FortGameModeAthena");
    if (game_mode) {
        (void)ref.InvokeNamedFunction(game_mode, "SpawnInitialFloorLoot");
        (void)ref.InvokeNamedFunction(game_mode, "InitializeSupplyDrops");
        (void)ref.InvokeNamedFunction(game_mode, "InitializeLlamas");
        if (caps.supports_gold_bars) {
            (void)ref.InvokeNamedFunction(game_mode, "InitializeVendingMachines");
        }
    }

    // Spawn Fortnite Sprites & Shrines (WID_Sprite_* / ESD_*) only on compatible builds (Ch6+ / v33+).
    if (caps.supports_sprites) {
        static const char* kSpriteTemplates[] = {
            "WID_Sprite_Air",
            "WID_Sprite_Water",
            "ESD_Sprite_Earth",
            "ESD_Sprite_Shrine",
        };
        std::lock_guard<std::mutex> lock(g_cfg_mtx);
        g_active_sprites.clear();
        for (uint32_t i = 0; i < 4; ++i) {
            SpriteEntityState sp;
            sp.sprite_id = i + 1;
            sp.template_id = kSpriteTemplates[i];
            sp.mastery_level = 1;
            sp.dust_amount = 25;
            sp.extracted = false;
            sp.location = {static_cast<double>(i) * 2400.0 - 3600.0, 1200.0, 500.0};
            g_active_sprites.push_back(std::move(sp));
        }
    }
}

void GameModeManager::ApplyReplicationOptimizations(uint32_t active_actor_count) {
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return;

    // Tune NetUpdateFrequency smoothly for 50-100 player lobbies to eliminate rubber-banding.
    const float pawn_net_freq = (active_actor_count >= 50) ? 30.0f : 60.0f;
    const float bot_net_freq = (active_actor_count >= 50) ? 15.0f : 30.0f;
    if (ProjectR::UE5::UObject* pawn_cdo = ref.FindObjectByFullName("Default__FortPlayerPawnAthena")) {
        (void)ref.WritePropertyBytes(pawn_cdo, "NetUpdateFrequency", &pawn_net_freq, sizeof(pawn_net_freq));
    }
    if (ProjectR::UE5::UObject* bot_cdo = ref.FindObjectByFullName("Default__FortPlayerPawn_Bot")) {
        (void)ref.WritePropertyBytes(bot_cdo, "NetUpdateFrequency", &bot_net_freq, sizeof(bot_net_freq));
    }
}

void GameModeManager::AdvanceStormPhase(double dt, double match_seconds) {
    const bool late = g_late_game.load();
    const StormPhaseConfig* phases = late ? kLateGameStormPhases : kStandardStormPhases;
    const size_t count = late ? 4 : 9;

    double elapsed_cursor = late ? 0.0 : 45.0;
    size_t idx = 0;
    for (size_t i = 0; i < count; ++i) {
        const double window = phases[i].shrink_duration_sec + phases[i].hold_duration_sec;
        if (match_seconds < elapsed_cursor + window || i == count - 1) {
            idx = i;
            break;
        }
        elapsed_cursor += window;
    }

    const auto& cur = phases[idx];
    g_storm_phase_idx.store(cur.phase_index);
    const double current_r = g_storm_radius.load();
    if (current_r > cur.target_radius) {
        const double shrink_rate = std::max(25.0, (current_r - cur.target_radius) / std::max(1.0, cur.shrink_duration_sec));
        g_storm_radius.store(std::max(cur.target_radius, current_r - shrink_rate * dt));
    }

    // Disable Reload respawns once endgame moving zones begin.
    if (CurrentMode() == GamePlaylistMode::Reload && cur.phase_index >= 5) {
        g_reload_reboot_enabled.store(false);
    }
}

void GameModeManager::TriggerMatchEnd(bool victory, uint32_t eliminations, bool crown_win) {
    if (g_match_ended_posted.exchange(true)) return;
    g_phase.store(static_cast<int>(MatchPhase::EndGame));

    const auto mode = CurrentMode();
    if (mode == GamePlaylistMode::SaveTheWorld) {
        (void)StwManager::Instance().CommitOutpostAndRewards(victory, ActiveAccountId());
    } else {
        MatchRewardPayload reward;
        reward.account_id = ActiveAccountId();
        reward.match_id = ActiveMatchId();
        reward.mode = (mode == GamePlaylistMode::Creative)      ? "creative"
                    : (mode == GamePlaylistMode::PartyRoyale)   ? "party_royale"
                                                                : "battle_royale";
        reward.eliminations = eliminations;
        reward.victory_royale = victory;
        reward.crown_win = crown_win && victory;
        reward.xp_earned = static_cast<uint64_t>(eliminations) * 750ULL + (victory ? 12000ULL : 2500ULL);
        reward.gold_bars_delta = static_cast<int32_t>(eliminations * 25 + (victory ? 150 : 0));
        reward.playlist_id = CurrentPlaylist();
        (void)RewardReporter::Instance().PostMatchReward(reward);
        // Infinite Royale: a Battle Royale win turns the player into an Infinite.
        if (victory && (mode == GamePlaylistMode::BattleRoyale || mode == GamePlaylistMode::ZeroBuild)) {
            (void)InfiniteRoyaleManager::Instance().RecordWin(
                ActiveAccountId(), ActiveMatchId(), CurrentPlaylist());
        }
    }

    g_phase.store(static_cast<int>(MatchPhase::PostMatch));
}

void GameModeManager::PerformPostMatchCleanup() {
    BotManager::Instance().ClearAll();
    StwManager::Instance().Reset();
    Arena1v1Manager::Instance().Reset();
    g_arena_eliminations.store(0);
    ProjectR::Creative::CreativeMinigameController::Instance().Reset();
    ProjectR::Creative::CreativeDeviceEngine::Instance().Reset();
    ProjectR::Creative::CreativePhoneHandler::Instance().Reset();
    ProjectR::Creative::CreativeVolumeManager::Instance().Reset();
    std::lock_guard<std::mutex> lock(g_cfg_mtx);
    g_active_sprites.clear();
    g_world_initialized.store(false);
    g_loadout_applied.store(false);
}

void GameModeManager::TickLoop() {
    const uint32_t hz = g_tick_rate.load();
    const auto interval = std::chrono::microseconds(1'000'000 / (hz > 0 ? hz : 60));
    const double dt = 1.0 / static_cast<double>(hz > 0 ? hz : 60);
    double match_seconds = 0.0;
    char pkt_buf[1024]{};

    while (g_running.load()) {
        auto frame_start = std::chrono::steady_clock::now();
        const uint64_t tick = g_tick_count.fetch_add(1) + 1;
        match_seconds += dt;

        // Follow the in-game mode selection while the session is running.
        if ((tick % 120ULL) == 1ULL) {
            const std::string backend_playlist = FetchBackendPlaylist();
            if (!backend_playlist.empty() && backend_playlist != CurrentPlaylist()) {
                ApplyLivePlaylist(backend_playlist);
            }
        }

        // Non-blocking UDP control/heartbeat poll (PING/END/STATUS)
        if (g_udp_socket != INVALID_SOCKET) {
            sockaddr_in sender{};
            int sender_len = sizeof(sender);
            const int recvd = recvfrom(
                g_udp_socket, pkt_buf, static_cast<int>(sizeof(pkt_buf) - 1), 0,
                reinterpret_cast<sockaddr*>(&sender), &sender_len);
            if (recvd > 0) {
                pkt_buf[recvd] = '\0';
                const std::string cmd(pkt_buf);
                if (cmd.rfind("PING", 0) == 0) {
                    const char* pong = "PONG";
                    sendto(g_udp_socket, pong, 4, 0, reinterpret_cast<sockaddr*>(&sender), sender_len);
                } else if (cmd.rfind("MATCH_END_WIN", 0) == 0) {
                    TriggerMatchEnd(true, 1, true);
                } else if (cmd.rfind("MATCH_END_LOSS", 0) == 0) {
                    TriggerMatchEnd(false, 0, false);
                } else if (cmd.rfind("ARENA_ELIM", 0) == 0) {
                    (void)g_arena_eliminations.fetch_add(1);
                } else if (cmd.rfind("CHAT ", 0) == 0 || cmd.rfind("CMD ", 0) == 0) {
                    const size_t space = cmd.find(' ');
                    const std::string line = (space != std::string::npos) ? cmd.substr(space + 1) : "";
                    ProjectR::Commands::SessionContext sctx;
                    sctx.account_id = ActiveAccountId();
                    sctx.build_version = CurrentBuildVersion();
                    sctx.is_stw_mode = (CurrentMode() == GamePlaylistMode::SaveTheWorld);
                    char mode_buf[32]{};
                    const DWORD mode_len = GetEnvironmentVariableA("PROJECTR_MODE", mode_buf, 32);
                    const std::string mode_str = (mode_len > 0 && mode_len < 32) ? std::string(mode_buf, mode_len) : "offline";
                    sctx.is_public_multiplayer = (mode_str == "online" || mode_str == "public");
                    sctx.is_admin = false;
                    sctx.allow_sandbox_cheats = !sctx.is_public_multiplayer;
                    const auto reply = ProjectR::Commands::ChatCommandRouter::Instance().Execute(sctx, line);
                    const std::string wire = (reply.ok ? "OK:" : "ERR:") + reply.reply;
                    sendto(g_udp_socket, wire.c_str(), static_cast<int>(wire.size()), 0,
                           reinterpret_cast<sockaddr*>(&sender), sender_len);
                } else if (cmd.rfind("STATUS", 0) == 0) {
                    std::ostringstream status;
                    status << "PHASE=" << g_phase.load()
                           << ";TICK=" << tick
                           << ";STORM=" << static_cast<int>(g_storm_radius.load())
                           << ";BOTS=" << BotManager::Instance().ActiveBotCount()
                           << ";SURVIVORS=" << StwManager::Instance().ActiveSurvivorCount()
                           << ";LOOT=" << StwManager::Instance().ActiveLootCount()
                           << ";INFINITE=" << (InfiniteRoyaleManager::Instance().IsInfinite() ? 1 : 0)
                           << ";ARENA=" << (Arena1v1Manager::Instance().IsActive() ? 1 : 0)
                           << ";ARENA_RESETS=" << Arena1v1Manager::Instance().ResetCount();
                    const std::string s = status.str();
                    sendto(g_udp_socket, s.c_str(), static_cast<int>(s.size()), 0,
                           reinterpret_cast<sockaddr*>(&sender), sender_len);
                }
            }
        }

        const auto mode = CurrentMode();
        const bool is_stw = (mode == GamePlaylistMode::SaveTheWorld);
        auto& ref = ProjectR::UE5::ReflectionResolver::Instance();

        // Poll the Infinite Royale state every two seconds and re-apply changes.
        if ((tick % 120ULL) == 61ULL) {
            (void)InfiniteRoyaleManager::Instance().RefreshState();
            (void)InfiniteRoyaleManager::Instance().ApplyInfiniteState(ref.Capabilities());
        }

        // 1v1 arena auto-reset: settings file is written by the backend lobby API.
        if ((tick % 30ULL) == 1ULL) {
            (void)Arena1v1Manager::Instance().RefreshSettings();
        }
        (void)Arena1v1Manager::Instance().Tick(dt, g_arena_eliminations.load());

        // Ensure possession + McpLoadoutApplier completes before Warmup ends.
        if (!g_loadout_applied.load() && (tick % 30 == 1)) {
            EnsurePlayersPossessedAndLoadoutApplied(ref.Capabilities());
        }

        const int phase = g_phase.load();
        if (phase != static_cast<int>(MatchPhase::EndGame) &&
            phase != static_cast<int>(MatchPhase::PostMatch)) {
            if (is_stw) {
                g_phase.store(static_cast<int>(MatchPhase::InMatch));
                StwManager::Instance().TickMission(dt);
            } else if (mode == GamePlaylistMode::Creative) {
                g_phase.store(static_cast<int>(MatchPhase::InMatch));
                ProjectR::Creative::CreativeMinigameController::Instance().TickMinigame(1, dt);
            } else {
                const bool late = g_late_game.load();
                if (!late && match_seconds < 15.0) {
                    g_phase.store(static_cast<int>(MatchPhase::Warmup));
                } else if (!late && match_seconds < 45.0) {
                    if (g_phase.exchange(static_cast<int>(MatchPhase::BusDrop)) != static_cast<int>(MatchPhase::BusDrop)) {
                        if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeAthena")) {
                            (void)ref.InvokeNamedFunction(gm, "StartAircraftPhase");
                        }
                    }
                } else {
                    g_phase.store(static_cast<int>(MatchPhase::InMatch));
                    AdvanceStormPhase(dt, match_seconds);
                }
            }
            if (mode != GamePlaylistMode::Creative) {
                BotManager::Instance().TickBots(dt, g_storm_radius.load() * 0.85, is_stw);
            }
        }

        // Creative / Party Royale periodic 15-minute reward commit (54,000 ticks at 60 Hz)
        if ((mode == GamePlaylistMode::Creative || mode == GamePlaylistMode::PartyRoyale) &&
            tick > 0 && (tick % (static_cast<uint64_t>(hz) * 60ULL * 15ULL) == 0)) {
            MatchRewardPayload reward;
            reward.account_id = ActiveAccountId();
            reward.match_id = ActiveMatchId();
            reward.mode = (mode == GamePlaylistMode::Creative) ? "creative" : "party_royale";
            reward.creative_minutes = 15;
            (void)RewardReporter::Instance().PostMatchReward(reward);
        }

        auto elapsed = std::chrono::steady_clock::now() - frame_start;
        if (elapsed < interval) {
            std::this_thread::sleep_for(interval - elapsed);
        }
    }
}

} // namespace ProjectR::Server
