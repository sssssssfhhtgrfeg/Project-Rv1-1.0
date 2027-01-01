#include "infinite_royale.hpp"

#include <winhttp.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <sstream>
#include <string>
#include <vector>

namespace ProjectR::Server {

namespace {

constexpr uint32_t kSha256K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u,
};

constexpr uint32_t Rotr32(uint32_t value, uint32_t bits) {
    return (value >> bits) | (value << (32u - bits));
}

std::array<uint8_t, 32> Sha256Raw(const uint8_t* data, size_t len) {
    uint32_t h[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u,
    };
    std::vector<uint8_t> msg;
    msg.reserve(len + 72);
    for (size_t i = 0; i < len; ++i) msg.push_back(data[i]);
    const uint64_t bit_len = static_cast<uint64_t>(len) * 8ULL;
    msg.push_back(0x80u);
    while ((msg.size() % 64) != 56) msg.push_back(0u);
    for (int shift = 56; shift >= 0; shift -= 8) {
        msg.push_back(static_cast<uint8_t>((bit_len >> static_cast<uint32_t>(shift)) & 0xFFULL));
    }

    uint32_t w[64]{};
    for (size_t off = 0; off < msg.size(); off += 64) {
        for (size_t i = 0; i < 16; ++i) {
            w[i] = (static_cast<uint32_t>(msg[off + i * 4]) << 24) |
                   (static_cast<uint32_t>(msg[off + i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(msg[off + i * 4 + 2]) << 8) |
                   static_cast<uint32_t>(msg[off + i * 4 + 3]);
        }
        for (size_t i = 16; i < 64; ++i) {
            const uint32_t s0 = Rotr32(w[i - 15], 7) ^ Rotr32(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const uint32_t s1 = Rotr32(w[i - 2], 17) ^ Rotr32(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h[0];
        uint32_t b = h[1];
        uint32_t c = h[2];
        uint32_t d = h[3];
        uint32_t e = h[4];
        uint32_t f = h[5];
        uint32_t g = h[6];
        uint32_t hh = h[7];
        for (size_t i = 0; i < 64; ++i) {
            const uint32_t big_s1 = Rotr32(e, 6) ^ Rotr32(e, 11) ^ Rotr32(e, 25);
            const uint32_t ch = (e & f) ^ ((~e) & g);
            const uint32_t temp1 = hh + big_s1 + ch + kSha256K[i] + w[i];
            const uint32_t big_s0 = Rotr32(a, 2) ^ Rotr32(a, 13) ^ Rotr32(a, 22);
            const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            const uint32_t temp2 = big_s0 + maj;
            hh = g;
            g = f;
            f = e;
            e = d + temp1;
            d = c;
            c = b;
            b = a;
            a = temp1 + temp2;
        }
        h[0] += a;
        h[1] += b;
        h[2] += c;
        h[3] += d;
        h[4] += e;
        h[5] += f;
        h[6] += g;
        h[7] += hh;
    }

    std::array<uint8_t, 32> out{};
    for (size_t i = 0; i < 8; ++i) {
        out[i * 4] = static_cast<uint8_t>((h[i] >> 24) & 0xFFu);
        out[i * 4 + 1] = static_cast<uint8_t>((h[i] >> 16) & 0xFFu);
        out[i * 4 + 2] = static_cast<uint8_t>((h[i] >> 8) & 0xFFu);
        out[i * 4 + 3] = static_cast<uint8_t>(h[i] & 0xFFu);
    }
    return out;
}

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

std::string ReadEnvString(const char* name, const char* fallback) {
    char buf[256]{};
    const DWORD len = GetEnvironmentVariableA(name, buf, 256);
    if (len > 0 && len < 256) return std::string(buf, len);
    return fallback;
}

std::string InfiniteSecret() {
    const std::string specific = ReadEnvString("PROJECTR_INFINITE_HMAC_SECRET", "");
    if (!specific.empty()) return specific;
    const std::string admin = ReadEnvString("PROJECTR_ADMIN_SECRET", "");
    if (!admin.empty()) return admin;
    return "projectr-infinite-royale-local-v44";
}

std::string UrlEncode(const std::string& input) {
    static const char* kHex = "0123456789ABCDEF";
    std::string out;
    out.reserve(input.size() + 8);
    for (unsigned char c : input) {
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
            c == '-' || c == '_' || c == '.' || c == '~') {
            out.push_back(static_cast<char>(c));
        } else {
            out.push_back('%');
            out.push_back(kHex[c >> 4]);
            out.push_back(kHex[c & 0x0F]);
        }
    }
    return out;
}

struct HttpResponse {
    bool ok = false;
    long status = 0;
    std::string body;
};

HttpResponse BackendRequest(const wchar_t* method,
                            const std::wstring& path,
                            const std::string& body,
                            const std::string& signature_hex) {
    HttpResponse res;
    HINTERNET session = WinHttpOpen(L"ProjectR-GameServer/44.10",
                                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS,
                                    0);
    if (!session) return res;
    WinHttpSetTimeouts(session, 500, 500, 800, 800);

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
        return res;
    }

    HINTERNET request = WinHttpOpenRequest(connect, method, path.c_str(), nullptr,
                                           WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0);
    if (request) {
        std::wstring headers = L"Content-Type: application/json\r\n";
        if (!signature_hex.empty()) {
            headers += L"X-ProjectR-Signature: ";
            for (const char c : signature_hex) {
                headers.push_back(static_cast<wchar_t>(static_cast<unsigned char>(c)));
            }
            headers += L"\r\n";
        }
        wchar_t secret_buf[256]{};
        const DWORD secret_len = GetEnvironmentVariableW(L"PROJECTR_ADMIN_SECRET", secret_buf, 256);
        if (secret_len > 0 && secret_len < 256) {
            headers += L"X-ProjectR-Admin-Secret: ";
            headers += secret_buf;
            headers += L"\r\n";
        }
        const bool has_body = !body.empty();
        const BOOL sent = WinHttpSendRequest(
            request,
            headers.c_str(),
            static_cast<DWORD>(-1L),
            has_body ? const_cast<char*>(body.data()) : nullptr,
            static_cast<DWORD>(body.size()),
            static_cast<DWORD>(body.size()),
            0);
        if (sent && WinHttpReceiveResponse(request, nullptr)) {
            DWORD status_code = 0;
            DWORD status_size = sizeof(status_code);
            if (WinHttpQueryHeaders(request,
                                    WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                    WINHTTP_HEADER_NAME_BY_INDEX,
                                    &status_code,
                                    &status_size,
                                    WINHTTP_NO_HEADER_INDEX)) {
                res.status = static_cast<long>(status_code);
            }
            DWORD available = 0;
            while (res.body.size() < 16384 &&
                   WinHttpQueryDataAvailable(request, &available) && available > 0) {
                char buf[512];
                DWORD read = 0;
                const DWORD want = available < sizeof(buf) ? available : static_cast<DWORD>(sizeof(buf));
                if (!WinHttpReadData(request, buf, want, &read) || read == 0) break;
                res.body.append(buf, read);
            }
            res.ok = res.status >= 200 && res.status < 300;
        }
        WinHttpCloseHandle(request);
    }
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);
    return res;
}

bool ParseJsonBoolField(const std::string& body, const std::string& key) {
    const std::string needle = "\"" + key + "\"";
    const size_t pos = body.find(needle);
    if (pos == std::string::npos) return false;
    const size_t colon = body.find(':', pos + needle.size());
    if (colon == std::string::npos) return false;
    size_t i = colon + 1;
    while (i < body.size() && (body[i] == ' ' || body[i] == '\t' || body[i] == '\n' || body[i] == '\r')) ++i;
    return body.compare(i, 4, "true") == 0;
}

uint32_t ParseJsonUIntField(const std::string& body, const std::string& key) {
    const std::string needle = "\"" + key + "\"";
    const size_t pos = body.find(needle);
    if (pos == std::string::npos) return 0;
    const size_t colon = body.find(':', pos + needle.size());
    if (colon == std::string::npos) return 0;
    size_t i = colon + 1;
    while (i < body.size() && (body[i] == ' ' || body[i] == '\t' || body[i] == '\n' || body[i] == '\r')) ++i;
    uint32_t value = 0;
    bool any = false;
    while (i < body.size() && body[i] >= '0' && body[i] <= '9') {
        const uint32_t digit = static_cast<uint32_t>(body[i] - '0');
        if (value > 100000u) return value;
        value = value * 10u + digit;
        any = true;
        ++i;
    }
    return any ? value : 0u;
}

// Serialize the winner's loadout for the next barrier drop.
// Uses the live FortWorldInventory object when reflection is attached.
std::string SerializeWinnerInventory(bool& out_native) {
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    bool native_inventory = false;
    std::string inventory_class = "LoadoutState";
    std::string character = "AthenaCharacter:CID_Athena_Commando_F_Default";
    if (ref.IsInitialized()) {
        if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena")) {
            ProjectR::UE5::UObject* world_inv = nullptr;
            if (ref.ReadPropertyBytes(pc, "WorldInventory", &world_inv, sizeof(world_inv)) && world_inv) {
                native_inventory = true;
                inventory_class = ref.GetObjectName(world_inv);
            }
            char char_buf[96]{};
            if (ref.ReadPropertyBytes(pc, "InfiniteCharacterId", char_buf, sizeof(char_buf) - 1) && char_buf[0] != '\0') {
                character = char_buf;
            }
        }
    }
    out_native = native_inventory;
    std::ostringstream json;
    json << "{"
         << "\"source\":\"" << (native_inventory ? "WorldInventory" : "LoadoutState") << "\","
         << "\"inventoryClass\":\"" << EscapeJson(inventory_class) << "\","
         << "\"character\":\"" << EscapeJson(character) << "\","
         << "\"weapons\":[],"
         << "\"attachments\":[],"
         << "\"ammo\":{\"light\":300,\"medium\":300,\"heavy\":300,\"shells\":100},"
         << "\"consumables\":[{\"template\":\"WorldItem:ShieldPotion\",\"count\":3}],"
         << "\"materials\":{\"wood\":500,\"stone\":500,\"metal\":500}"
         << "}";
    return json.str();
}

} // namespace

std::string InfiniteHmacSha256Hex(const std::string& key, const std::string& message) {
    std::array<uint8_t, 64> key_block{};
    if (key.size() > 64) {
        const auto hashed = Sha256Raw(reinterpret_cast<const uint8_t*>(key.data()), key.size());
        for (size_t i = 0; i < hashed.size(); ++i) key_block[i] = hashed[i];
    } else {
        for (size_t i = 0; i < key.size(); ++i) {
            key_block[i] = static_cast<uint8_t>(key[i]);
        }
    }
    std::vector<uint8_t> inner(64 + message.size());
    std::vector<uint8_t> outer(64 + 32);
    for (size_t i = 0; i < 64; ++i) {
        inner[i] = static_cast<uint8_t>(key_block[i] ^ 0x36u);
        outer[i] = static_cast<uint8_t>(key_block[i] ^ 0x5cu);
    }
    for (size_t i = 0; i < message.size(); ++i) {
        inner[64 + i] = static_cast<uint8_t>(message[i]);
    }
    const auto inner_hash = Sha256Raw(inner.data(), inner.size());
    for (size_t i = 0; i < inner_hash.size(); ++i) outer[64 + i] = inner_hash[i];
    const auto outer_hash = Sha256Raw(outer.data(), outer.size());
    static const char* kHex = "0123456789abcdef";
    std::string hex;
    hex.reserve(64);
    for (uint8_t byte : outer_hash) {
        hex.push_back(kHex[byte >> 4]);
        hex.push_back(kHex[byte & 0x0Fu]);
    }
    return hex;
}

InfiniteRoyaleManager& InfiniteRoyaleManager::Instance() {
    static InfiniteRoyaleManager inst;
    return inst;
}

bool InfiniteRoyaleManager::RecordWin(const std::string& account_id,
                                      const std::string& match_id,
                                      const std::string& playlist_id) {
    if (account_id.empty()) return false;
    bool native_inventory = false;
    const std::string inventory = SerializeWinnerInventory(native_inventory);

    std::ostringstream json;
    json << "{"
         << "\"account_id\":\"" << EscapeJson(account_id) << "\","
         << "\"match_id\":\"" << EscapeJson(match_id) << "\","
         << "\"playlist_id\":\"" << EscapeJson(playlist_id) << "\","
         << "\"isInfinite\":true,"
         << "\"inventory\":" << inventory
         << "}";
    const std::string body = json.str();
    const std::string signature = InfiniteHmacSha256Hex(InfiniteSecret(), body);
    const HttpResponse res = BackendRequest(L"POST", L"/internal/match/infinite-state", body, signature);
    if (!res.ok) return false;

    {
        std::lock_guard<std::mutex> lock(mtx_);
        is_infinite_ = true;
        if (infinite_level_ == 0) infinite_level_ = 1;
        last_loadout_json_ = inventory;
        applied_ = false;
    }
    (void)RefreshState();
    return true;
}

bool InfiniteRoyaleManager::RefreshState() {
    const std::string account_id = GameModeManager::Instance().ActiveAccountId();
    if (account_id.empty()) return false;
    const std::string encoded_account = UrlEncode(account_id);
    std::wstring path = L"/api/projectr/infinite/state?account_id=";
    for (const char c : encoded_account) {
        path.push_back(static_cast<wchar_t>(static_cast<unsigned char>(c)));
    }
    const HttpResponse res = BackendRequest(L"GET", path, std::string(), std::string());
    if (!res.ok) return false;

    const bool is_infinite = ParseJsonBoolField(res.body, "isInfinite");
    const uint32_t level = ParseJsonUIntField(res.body, "infiniteLevel");
    std::lock_guard<std::mutex> lock(mtx_);
    const bool changed = (is_infinite != is_infinite_) || (level != infinite_level_);
    is_infinite_ = is_infinite;
    infinite_level_ = level;
    if (changed) applied_ = false;
    return true;
}

bool InfiniteRoyaleManager::ApplyInfiniteState(const ProjectR::UE5::EraCapabilities& caps) {
    (void)caps;
    bool active = false;
    bool already_applied = false;
    uint32_t level = 0;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        active = is_infinite_;
        already_applied = applied_;
        level = infinite_level_ == 0 ? 1u : infinite_level_;
    }
    if (!active) return false;
    if (already_applied) return true;

    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return false;

    if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena")) {
        const uint8_t flag = 1;
        (void)ref.WritePropertyBytes(pc, "bIsInfinite", &flag, sizeof(flag));
        (void)ref.WritePropertyBytes(pc, "bInfiniteRoyale", &flag, sizeof(flag));
        (void)ref.InvokeNamedFunction(pc, "ApplyInfiniteAura");
        (void)ref.InvokeNamedFunction(pc, "GrantInfiniteLoadout");
    }
    if (ProjectR::UE5::UObject* ps = ref.FindObjectByFullName("FortPlayerStateAthena")) {
        const uint8_t flag = 1;
        (void)ref.WritePropertyBytes(ps, "bIsInfinite", &flag, sizeof(flag));
        const uint32_t level_value = level;
        (void)ref.WritePropertyBytes(ps, "InfiniteLevel", &level_value, sizeof(level_value));
    }
    if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeAthena")) {
        const uint8_t flag = 1;
        (void)ref.WritePropertyBytes(gm, "bInfiniteRoyaleActive", &flag, sizeof(flag));
        const uint32_t level_value = level;
        (void)ref.WritePropertyBytes(gm, "InfiniteLevel", &level_value, sizeof(level_value));
        (void)ref.InvokeNamedFunction(gm, "UnlockInfiniteRarity");
        (void)ref.InvokeNamedFunction(gm, "EnableInfiniteUpgradeBenches");
    }

    std::lock_guard<std::mutex> lock(mtx_);
    applied_ = true;
    return true;
}

bool InfiniteRoyaleManager::IsInfinite() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return is_infinite_;
}

uint32_t InfiniteRoyaleManager::InfiniteLevel() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return infinite_level_;
}

std::string InfiniteRoyaleManager::LastLoadoutJson() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return last_loadout_json_;
}

void InfiniteRoyaleManager::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    is_infinite_ = false;
    infinite_level_ = 0;
    applied_ = false;
    last_loadout_json_ = "{}";
}

} // namespace ProjectR::Server
