#include "PortalSyncSettings.hpp"

#include <cctype>
#include <cstdlib>
#include <fstream>
#include <initializer_list>
#include <sstream>

namespace ProjectR::Portal {

namespace {

constexpr uint32_t kMaxVictoryCrowns = 99999;
constexpr size_t kMaxRankedRankLength = 32;

bool IsJsonSpace(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

// Reads a JSON string token that starts at json[pos] == '"'. Advances pos past the quote.
bool ReadJsonString(const std::string& json, size_t& pos, std::string& out) {
    if (pos >= json.size() || json[pos] != '"') return false;
    ++pos;
    out.clear();
    while (pos < json.size()) {
        const char c = json[pos++];
        if (c == '"') return true;
        if (c != '\\') {
            out.push_back(c);
            continue;
        }
        if (pos >= json.size()) return false;
        const char esc = json[pos++];
        switch (esc) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
            if (pos + 4 > json.size()) return false;
            unsigned code = 0;
            for (int i = 0; i < 4; ++i) {
                const char h = json[pos++];
                code <<= 4;
                if (h >= '0' && h <= '9') {
                    code |= static_cast<unsigned>(h - '0');
                } else if (h >= 'a' && h <= 'f') {
                    code |= static_cast<unsigned>(h - 'a' + 10);
                } else if (h >= 'A' && h <= 'F') {
                    code |= static_cast<unsigned>(h - 'A' + 10);
                } else {
                    return false;
                }
            }
            out.push_back(code <= 0x7F ? static_cast<char>(code) : '?');
            break;
        }
        default:
            out.push_back(esc);
            break;
        }
    }
    return false;
}

// Finds a key of the top-level JSON object and points value_pos at its value.
bool FindTopLevelKey(const std::string& json, const std::string& key, size_t& value_pos) {
    int depth = 0;
    size_t i = 0;
    while (i < json.size()) {
        const char c = json[i];
        if (c == '"') {
            std::string token;
            size_t scan = i;
            if (!ReadJsonString(json, scan, token)) return false;
            i = scan;
            if (depth == 1 && token == key) {
                size_t p = i;
                while (p < json.size() && IsJsonSpace(json[p])) ++p;
                if (p < json.size() && json[p] == ':') {
                    ++p;
                    while (p < json.size() && IsJsonSpace(json[p])) ++p;
                    if (p < json.size()) {
                        value_pos = p;
                        return true;
                    }
                    return false;
                }
            }
            continue;
        }
        if (c == '{' || c == '[') ++depth;
        else if (c == '}' || c == ']') { if (depth > 0) --depth; }
        ++i;
    }
    return false;
}

bool ReadBoolValue(const std::string& json, size_t pos, bool& out) {
    if (json.compare(pos, 4, "true") == 0) {
        out = true;
        return true;
    }
    if (json.compare(pos, 5, "false") == 0) {
        out = false;
        return true;
    }
    return false;
}

bool ReadUIntValue(const std::string& json, size_t pos, uint32_t& out) {
    if (pos >= json.size() || !std::isdigit(static_cast<unsigned char>(json[pos]))) return false;
    uint64_t value = 0;
    while (pos < json.size() && std::isdigit(static_cast<unsigned char>(json[pos]))) {
        value = value * 10 + static_cast<uint64_t>(json[pos] - '0');
        if (value > 0xFFFFFFFFull) value = 0xFFFFFFFFull;
        ++pos;
    }
    out = static_cast<uint32_t>(value);
    return true;
}

std::string EscapeJsonString(const std::string& input) {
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

} // namespace

PortalSyncSettings DefaultSettings() {
    return PortalSyncSettings{};
}

std::string TrimAscii(const std::string& s) {
    size_t start = 0;
    while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) ++start;
    size_t end = s.size();
    while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) --end;
    return s.substr(start, end - start);
}

std::string SanitizeRankedRank(const std::string& raw) {
    const std::string trimmed = TrimAscii(raw);
    std::string cleaned;
    cleaned.reserve(trimmed.size());
    for (unsigned char c : trimmed) {
        if (c < 0x20 || c == 0x7F) continue;
        if (cleaned.size() >= kMaxRankedRankLength) break;
        cleaned.push_back(static_cast<char>(c));
    }
    cleaned = TrimAscii(cleaned);
    if (cleaned.empty()) return "Unreal #1";
    return cleaned;
}

PortalSyncSettings Sanitize(PortalSyncSettings settings) {
    if (settings.victory_crowns > kMaxVictoryCrowns) settings.victory_crowns = kMaxVictoryCrowns;
    settings.ranked_rank = SanitizeRankedRank(settings.ranked_rank);
    return settings;
}

bool ParsePortalSyncJson(const std::string& json, PortalSyncSettings& out) {
    PortalSyncSettings parsed = DefaultSettings();
    bool found_any = false;
    size_t value_pos = 0;

    auto read_bool = [&](std::initializer_list<const char*> keys, bool& target) {
        for (const char* key : keys) {
            if (!FindTopLevelKey(json, key, value_pos)) continue;
            bool value = target;
            if (ReadBoolValue(json, value_pos, value)) {
                target = value;
                found_any = true;
            }
            return;
        }
    };
    auto read_uint = [&](std::initializer_list<const char*> keys, uint32_t& target) {
        for (const char* key : keys) {
            if (!FindTopLevelKey(json, key, value_pos)) continue;
            uint32_t value = target;
            if (ReadUIntValue(json, value_pos, value)) {
                target = value;
                found_any = true;
            }
            return;
        }
    };
    auto read_string = [&](std::initializer_list<const char*> keys, std::string& target) {
        for (const char* key : keys) {
            if (!FindTopLevelKey(json, key, value_pos)) continue;
            std::string value;
            if (ReadJsonString(json, value_pos, value)) {
                target = value;
                found_any = true;
            }
            return;
        }
    };

    read_bool({"disableMarks", "disable_marks"}, parsed.disable_marks);
    read_bool({"classicEmoteWheel", "classic_emote_wheel"}, parsed.classic_emote_wheel);
    read_uint({"victoryCrowns", "victory_crowns"}, parsed.victory_crowns);
    read_string({"rankedRank", "ranked_rank"}, parsed.ranked_rank);

    out = Sanitize(parsed);
    return found_any;
}

std::string PortalSyncToJson(const PortalSyncSettings& settings) {
    std::ostringstream out;
    out << "{"
        << "\"disableMarks\":" << (settings.disable_marks ? "true" : "false") << ","
        << "\"classicEmoteWheel\":" << (settings.classic_emote_wheel ? "true" : "false") << ","
        << "\"victoryCrowns\":" << settings.victory_crowns << ","
        << "\"rankedRank\":\"" << EscapeJsonString(settings.ranked_rank) << "\""
        << "}";
    return out.str();
}

PortalSyncSettings LoadPortalSyncFromEnvironmentOrVaultFile(
    const std::string& vault_path,
    const char** out_source) {
    auto set_source = [&](const char* source) {
        if (out_source) *out_source = source;
    };

    if (const char* env_raw = std::getenv("PROJECTR_PORTAL_SYNC_JSON")) {
        PortalSyncSettings parsed;
        if (env_raw && *env_raw && ParsePortalSyncJson(env_raw, parsed)) {
            set_source("env");
            return parsed;
        }
    }

    std::string path = TrimAscii(vault_path);
    if (path.empty()) {
        if (const char* env_path = std::getenv("PROJECTR_PORTAL_VAULT")) {
            path = TrimAscii(env_path ? env_path : "");
        }
    }
    if (path.empty()) path = "ProjectR_Data/portal_vault.json";

    std::ifstream file(path, std::ios::binary);
    if (file) {
        std::ostringstream buffer;
        buffer << file.rdbuf();
        PortalSyncSettings parsed;
        if (ParsePortalSyncJson(buffer.str(), parsed)) {
            set_source("vaultFile");
            return parsed;
        }
    }

    set_source("defaults");
    return DefaultSettings();
}

} // namespace ProjectR::Portal
