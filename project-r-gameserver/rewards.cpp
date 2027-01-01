#include "ue5_reflection.hpp"
#include <winhttp.h>
#include <sstream>

namespace ProjectR::Server {

namespace {
std::string EscapeJson(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (char c : input) {
        switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default: out += c; break;
        }
    }
    return out;
}

bool PostJsonToBackend(const wchar_t* path, const std::string& body) {
    HINTERNET session = WinHttpOpen(L"ProjectR-GameServer/44.10",
                                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS,
                                    0);
    if (!session) return false;

    wchar_t host_buf[128] = L"127.0.0.1";
    const DWORD host_len = GetEnvironmentVariableW(L"PROJECTR_HOST", host_buf, 128);
    const wchar_t* target_host = (host_len > 0 && host_len < 128) ? host_buf : L"127.0.0.1";

    INTERNET_PORT target_port = 3551;
    char port_buf[16]{};
    const DWORD port_len = GetEnvironmentVariableA("PROJECTR_HTTP_PORT", port_buf, 16);
    if (port_len > 0 && port_len < 16) {
        const int parsed = std::atoi(port_buf);
        if (parsed > 0 && parsed <= 65535) {
            target_port = static_cast<INTERNET_PORT>(parsed);
        }
    }

    HINTERNET connect = WinHttpConnect(session, target_host, target_port, 0);
    if (!connect) {
        WinHttpCloseHandle(session);
        return false;
    }

    HINTERNET request = WinHttpOpenRequest(connect,
                                           L"POST",
                                           path,
                                           nullptr,
                                           WINHTTP_NO_REFERER,
                                           WINHTTP_DEFAULT_ACCEPT_TYPES,
                                           0);
    if (!request) {
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return false;
    }

    std::wstring headers = L"Content-Type: application/json\r\n";
    wchar_t secret_buf[256]{};
    const DWORD secret_len = GetEnvironmentVariableW(L"PROJECTR_ADMIN_SECRET", secret_buf, 256);
    if (secret_len > 0 && secret_len < 256) {
        headers += L"X-ProjectR-Admin-Secret: ";
        headers += secret_buf;
        headers += L"\r\n";
    }

    BOOL sent = WinHttpSendRequest(request,
                                   headers.c_str(),
                                   static_cast<DWORD>(-1L),
                                   const_cast<char*>(body.data()),
                                   static_cast<DWORD>(body.size()),
                                   static_cast<DWORD>(body.size()),
                                   0);
    DWORD status_code = 0;
    DWORD status_size = sizeof(status_code);
    BOOL ok = FALSE;
    if (sent && WinHttpReceiveResponse(request, nullptr)) {
        ok = WinHttpQueryHeaders(
            request,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &status_code,
            &status_size,
            WINHTTP_NO_HEADER_INDEX);
    }

    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);
    return ok == TRUE && status_code >= 200 && status_code < 300;
}
} // namespace

RewardReporter& RewardReporter::Instance() {
    static RewardReporter inst;
    return inst;
}

bool RewardReporter::PostMatchReward(const MatchRewardPayload& payload) {
    std::ostringstream json;
    json << "{"
         << "\"account_id\":\"" << EscapeJson(payload.account_id) << "\","
         << "\"match_id\":\"" << EscapeJson(payload.match_id) << "\","
         << "\"mode\":\"" << EscapeJson(payload.mode) << "\","
         << "\"playlist_id\":\"" << EscapeJson(payload.playlist_id) << "\","
         << "\"eliminations\":" << payload.eliminations << ","
         << "\"victory_royale\":" << (payload.victory_royale ? "true" : "false") << ","
         << "\"crown_win\":" << (payload.crown_win ? "true" : "false") << ","
         << "\"creative_minutes\":" << payload.creative_minutes << ","
         << "\"stw_mission_completed\":" << (payload.stw_mission_completed ? "true" : "false") << ","
         << "\"xp_earned\":" << payload.xp_earned << ","
         << "\"gold_bars_delta\":" << payload.gold_bars_delta << ","
         << "\"stw_mission_type\":\"" << EscapeJson(payload.stw_mission_type) << "\","
         << "\"stw_zone\":\"" << EscapeJson(payload.stw_zone) << "\","
         << "\"msk_mythic_cache\":" << (payload.msk_mythic_cache ? "true" : "false")
         << "}";
    return PostJsonToBackend(L"/api/projectr/match/reward", json.str());
}

bool RewardReporter::PostOutpostSnapshot(const OutpostSnapshot& snapshot) {
    std::ostringstream json;
    json << "{"
         << "\"account_id\":\"" << EscapeJson(snapshot.account_id) << "\","
         << "\"theater_id\":\"" << EscapeJson(snapshot.theater_id) << "\","
         << "\"structure_count\":" << snapshot.structure_count << ","
         << "\"trap_count\":" << snapshot.trap_count << ","
         << "\"avg_trap_durability\":" << snapshot.avg_trap_durability << ","
         << "\"serialized_state\":\"" << EscapeJson(snapshot.serialized_state_json) << "\""
         << "}";
    return PostJsonToBackend(L"/api/projectr/stw/outpost", json.str());
}

bool RewardReporter::PostCampaignCraftedInventory(const std::string& payload_json) {
    if (payload_json.empty()) return false;
    return PostJsonToBackend(L"/api/projectr/stw/outpost", payload_json);
}

bool RewardReporter::PostGameplayProgress(const std::string& account_id,
                                          int32_t gold_bars_delta,
                                          const std::string& quest_id,
                                          uint32_t increment) {
    std::ostringstream json;
    json << "{"
         << "\"account_id\":\"" << EscapeJson(account_id) << "\","
         << "\"gold_bars_delta\":" << gold_bars_delta << ","
         << "\"quest_id\":\"" << EscapeJson(quest_id) << "\","
         << "\"increment\":" << increment
         << "}";
    return PostJsonToBackend(L"/api/projectr/gameplay/progress", json.str());
}

bool SendHttpRequestToBackend(const wchar_t* method,
                                const std::wstring& path,
                                const std::string& body,
                                std::string* out_response) {
    HINTERNET session = WinHttpOpen(L"ProjectR-GameServer/44.10",
                                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS,
                                    0);
    if (!session) return false;

    wchar_t host_buf[128] = L"127.0.0.1";
    const DWORD host_len = GetEnvironmentVariableW(L"PROJECTR_HOST", host_buf, 128);
    const wchar_t* target_host = (host_len > 0 && host_len < 128) ? host_buf : L"127.0.0.1";

    INTERNET_PORT target_port = 3551;
    char port_buf[16]{};
    const DWORD port_len = GetEnvironmentVariableA("PROJECTR_HTTP_PORT", port_buf, 16);
    if (port_len > 0 && port_len < 16) {
        const int parsed = std::atoi(port_buf);
        if (parsed > 0 && parsed <= 65535) {
            target_port = static_cast<INTERNET_PORT>(parsed);
        }
    }

    HINTERNET connect = WinHttpConnect(session, target_host, target_port, 0);
    if (!connect) {
        WinHttpCloseHandle(session);
        return false;
    }

    HINTERNET request = WinHttpOpenRequest(connect,
                                           method,
                                           path.c_str(),
                                           nullptr,
                                           WINHTTP_NO_REFERER,
                                           WINHTTP_DEFAULT_ACCEPT_TYPES,
                                           0);
    if (!request) {
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return false;
    }

    std::wstring headers = L"Content-Type: application/json\r\n";
    wchar_t secret_buf[256]{};
    const DWORD secret_len = GetEnvironmentVariableW(L"PROJECTR_ADMIN_SECRET", secret_buf, 256);
    if (secret_len > 0 && secret_len < 256) {
        headers += L"X-ProjectR-Admin-Secret: ";
        headers += secret_buf;
        headers += L"\r\n";
    }

    BOOL sent = WinHttpSendRequest(request,
                                   headers.c_str(),
                                   static_cast<DWORD>(-1L),
                                   body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<char*>(body.data()),
                                   static_cast<DWORD>(body.size()),
                                   static_cast<DWORD>(body.size()),
                                   0);
    DWORD status_code = 0;
    DWORD status_size = sizeof(status_code);
    BOOL ok = FALSE;
    if (sent && WinHttpReceiveResponse(request, nullptr)) {
        ok = WinHttpQueryHeaders(
            request,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &status_code,
            &status_size,
            WINHTTP_NO_HEADER_INDEX);
        if (ok && out_response) {
            out_response->clear();
            DWORD avail = 0;
            while (WinHttpQueryDataAvailable(request, &avail) && avail > 0) {
                std::string chunk(avail, '\0');
                DWORD read = 0;
                if (WinHttpReadData(request, chunk.data(), avail, &read) && read > 0) {
                    out_response->append(chunk.data(), read);
                } else {
                    break;
                }
            }
        }
    }

    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);
    return ok == TRUE && status_code >= 200 && status_code < 300;
}

std::wstring ToWideAscii(const std::string& s) {
    return std::wstring(s.begin(), s.end());
}

bool RewardReporter::PostVoiceRoomNotify(const std::string& match_id, const std::string& account_id) {
    std::ostringstream json;
    json << "{"
         << "\"match_id\":\"" << EscapeJson(match_id) << "\","
         << "\"account_id\":\"" << EscapeJson(account_id) << "\""
         << "}";
    return PostJsonToBackend(L"/api/projectr/voice/token", json.str());
}

bool RewardReporter::PutCreativeIsland(const std::string& account_id,
                                       uint8_t slot_index,
                                       const std::string& island_json) {
    if (account_id.empty() || slot_index < 1 || slot_index > 10) return false;
    const std::wstring path = L"/fortnite/api/game/v2/creative/island/" + ToWideAscii(account_id) +
                              L"/" + std::to_wstring(slot_index);
    return SendHttpRequestToBackend(L"PUT", path, island_json, nullptr);
}

bool RewardReporter::GetCreativeIsland(const std::string& account_id,
                                       uint8_t slot_index,
                                       std::string& out_json) {
    if (account_id.empty() || slot_index < 1 || slot_index > 10) return false;
    const std::wstring path = L"/fortnite/api/game/v2/creative/island/" + ToWideAscii(account_id) +
                              L"/" + std::to_wstring(slot_index);
    return SendHttpRequestToBackend(L"GET", path, "", &out_json);
}

bool RewardReporter::GetCreativeMnemonic(const std::string& mnemonic, std::string& out_json) {
    if (mnemonic.empty()) return false;
    const std::wstring path = L"/links/api/fn/mnemonic/" + ToWideAscii(mnemonic);
    return SendHttpRequestToBackend(L"GET", path, "", &out_json);
}

} // namespace ProjectR::Server
