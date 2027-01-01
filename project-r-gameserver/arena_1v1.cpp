#include "arena_1v1.hpp"

#ifdef _WIN32
#include "ue5_reflection.hpp"
#endif

#include <cctype>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <string>

namespace ProjectR::Server {

namespace {

std::string ToLower(std::string value) {
    for (char& c : value) {
        c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    return value;
}

// Finds "key" : <value> in flat JSON text and returns the raw value token.
bool FindJsonToken(const std::string& json, const std::string& key, std::string& out) {
    const std::string needle = "\"" + key + "\"";
    size_t pos = json.find(needle);
    while (pos != std::string::npos) {
        size_t i = pos + needle.size();
        while (i < json.size() && std::isspace(static_cast<unsigned char>(json[i]))) ++i;
        if (i < json.size() && json[i] == ':') {
            ++i;
            while (i < json.size() && std::isspace(static_cast<unsigned char>(json[i]))) ++i;
            if (i >= json.size()) return false;
            if (json[i] == '"') {
                const size_t end = json.find('"', i + 1);
                if (end == std::string::npos) return false;
                out = json.substr(i + 1, end - i - 1);
            } else {
                size_t end = i;
                while (end < json.size() && json[end] != ',' && json[end] != '}' &&
                       !std::isspace(static_cast<unsigned char>(json[end]))) {
                    ++end;
                }
                out = json.substr(i, end - i);
            }
            return !out.empty();
        }
        pos = json.find(needle, pos + needle.size());
    }
    return false;
}

bool ReadBool(const std::string& json, const char* key, bool& out) {
    std::string token;
    if (!FindJsonToken(json, key, token)) return false;
    const std::string lower = ToLower(token);
    if (lower == "true" || lower == "1") {
        out = true;
        return true;
    }
    if (lower == "false" || lower == "0") {
        out = false;
        return true;
    }
    return false;
}

bool ReadUInt(const std::string& json, const char* key, uint32_t& out) {
    std::string token;
    if (!FindJsonToken(json, key, token)) return false;
    char* end = nullptr;
    const unsigned long parsed = std::strtoul(token.c_str(), &end, 10);
    if (end == token.c_str()) return false;
    out = static_cast<uint32_t>(parsed);
    return true;
}

bool ReadString(const std::string& json, const char* key, std::string& out) {
    std::string token;
    if (!FindJsonToken(json, key, token)) return false;
    out = token;
    return true;
}

} // namespace

Arena1v1Settings ParseArena1v1SettingsJson(const std::string& json) {
    Arena1v1Settings settings{};
    if (json.empty()) return settings;
    (void)ReadBool(json, "arena_1v1", settings.enabled);
    if (!settings.enabled) {
        (void)ReadBool(json, "arena1v1", settings.enabled);
    }
    if (!settings.enabled) {
        (void)ReadBool(json, "enabled", settings.enabled);
    }
    (void)ReadBool(json, "buildReset", settings.build_reset);
    (void)ReadBool(json, "build_reset", settings.build_reset);
    (void)ReadBool(json, "resetOnElimination", settings.reset_on_elimination);
    (void)ReadBool(json, "reset_on_elimination", settings.reset_on_elimination);
    (void)ReadBool(json, "unlimitedMats", settings.unlimited_mats);
    (void)ReadBool(json, "unlimited_mats", settings.unlimited_mats);
    (void)ReadBool(json, "unlimitedAmmo", settings.unlimited_ammo);
    (void)ReadBool(json, "unlimited_ammo", settings.unlimited_ammo);
    (void)ReadUInt(json, "autoResetSeconds", settings.auto_reset_seconds);
    (void)ReadUInt(json, "auto_reset_seconds", settings.auto_reset_seconds);
    (void)ReadString(json, "loadout", settings.loadout);
    if (settings.auto_reset_seconds < 3) settings.auto_reset_seconds = 3;
    if (settings.auto_reset_seconds > 600) settings.auto_reset_seconds = 600;
    if (settings.loadout.empty()) settings.loadout = "1v1_shotgun";
    return settings;
}

Arena1v1Settings ReadArena1v1SettingsFile(const std::string& path) {
    std::ifstream file(path, std::ios::binary);
    if (!file) return Arena1v1Settings{};
    std::ostringstream buffer;
    buffer << file.rdbuf();
    return ParseArena1v1SettingsJson(buffer.str());
}

std::string Arena1v1Manager::SettingsPath() {
    return "ProjectR_Data/arena_1v1_settings.json";
}

std::string Arena1v1Manager::LoadoutItemFor(const std::string& loadout) {
    const std::string lower = ToLower(loadout);
    if (lower.find("rho") != std::string::npos) return "Rho";
    if (lower.find("box") != std::string::npos) return "Boxfight";
    if (lower.find("custom") != std::string::npos) return "Custom";
    return "Shotgun";
}

Arena1v1Manager& Arena1v1Manager::Instance() {
    static Arena1v1Manager inst;
    return inst;
}

bool Arena1v1Manager::RefreshSettings() {
    // A missing file keeps the current arena state (the backend may not have saved yet).
    {
        std::ifstream probe(SettingsPath(), std::ios::binary);
        if (!probe) {
            std::lock_guard<std::mutex> lock(mtx_);
            return settings_.enabled;
        }
    }
    const Arena1v1Settings loaded = ReadArena1v1SettingsFile(SettingsPath());
    std::lock_guard<std::mutex> lock(mtx_);
    const bool changed = loaded.enabled != settings_.enabled ||
                         loaded.auto_reset_seconds != settings_.auto_reset_seconds ||
                         loaded.build_reset != settings_.build_reset ||
                         loaded.reset_on_elimination != settings_.reset_on_elimination ||
                         loaded.unlimited_mats != settings_.unlimited_mats ||
                         loaded.unlimited_ammo != settings_.unlimited_ammo ||
                         loaded.loadout != settings_.loadout;
    settings_ = loaded;
    if (changed) {
        applied_ = false;
        reset_timer_ = static_cast<double>(settings_.auto_reset_seconds);
    }
    return settings_.enabled;
}

void Arena1v1Manager::ApplySettings(const Arena1v1Settings& settings) {
    std::lock_guard<std::mutex> lock(mtx_);
    settings_ = settings;
    if (settings_.auto_reset_seconds < 3) settings_.auto_reset_seconds = 3;
    if (settings_.auto_reset_seconds > 600) settings_.auto_reset_seconds = 600;
    if (settings_.loadout.empty()) settings_.loadout = "1v1_shotgun";
    applied_ = false;
    reset_timer_ = static_cast<double>(settings_.auto_reset_seconds);
    last_eliminations_ = 0;
}

Arena1v1Settings Arena1v1Manager::Settings() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return settings_;
}

bool Arena1v1Manager::IsActive() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return settings_.enabled;
}

void Arena1v1Manager::ApplyUnlimitedFlags(const Arena1v1Settings& settings) const {
#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return;
    const uint8_t mats = settings.unlimited_mats ? 1 : 0;
    const uint8_t ammo = settings.unlimited_ammo ? 1 : 0;
    const uint8_t enabled = settings.enabled ? 1 : 0;
    const uint32_t seconds = settings.auto_reset_seconds;
    if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeAthena")) {
        (void)ref.WritePropertyBytes(gm, "bArena1v1Active", &enabled, sizeof(enabled));
        (void)ref.WritePropertyBytes(gm, "bArenaUnlimitedMats", &mats, sizeof(mats));
        (void)ref.WritePropertyBytes(gm, "bArenaUnlimitedAmmo", &ammo, sizeof(ammo));
        (void)ref.WritePropertyBytes(gm, "ArenaAutoResetSeconds", &seconds, sizeof(seconds));
    }
    if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena")) {
        (void)ref.WritePropertyBytes(pc, "bArenaUnlimitedMats", &mats, sizeof(mats));
        (void)ref.WritePropertyBytes(pc, "bArenaUnlimitedAmmo", &ammo, sizeof(ammo));
        (void)ref.WritePropertyBytes(pc, "bInfiniteMats", &mats, sizeof(mats));
        (void)ref.WritePropertyBytes(pc, "bInfiniteAmmo", &ammo, sizeof(ammo));
    }
#else
    (void)settings;
#endif
}

bool Arena1v1Manager::Tick(double dt, uint32_t eliminations_total) {
    double refresh = 0.0;
    bool enabled = false;
    bool trigger_elimination = false;
    bool trigger_timer = false;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        refresh_timer_ += dt > 0.0 ? dt : 0.0;
        if (refresh_timer_ >= 5.0) {
            refresh = refresh_timer_;
            refresh_timer_ = 0.0;
        } else {
            enabled = settings_.enabled;
            if (enabled) {
                const uint32_t previous = last_eliminations_;
                if (eliminations_total > previous) {
                    last_eliminations_ = eliminations_total;
                    if (settings_.reset_on_elimination) {
                        trigger_elimination = true;
                    }
                } else if (eliminations_total < previous) {
                    last_eliminations_ = eliminations_total;
                }
                if (!trigger_elimination) {
                    reset_timer_ -= dt > 0.0 ? dt : 0.0;
                    if (reset_timer_ <= 0.0) {
                        trigger_timer = true;
                    }
                }
            }
        }
    }
    (void)refresh;
    if (refresh > 0.0) {
        const bool active = RefreshSettings();
        std::lock_guard<std::mutex> lock(mtx_);
        if (!active) return false;
        // After a settings reload fall through to the normal timer rules.
        const uint32_t previous = last_eliminations_;
        if (eliminations_total > previous) {
            last_eliminations_ = eliminations_total;
            if (settings_.reset_on_elimination) trigger_elimination = true;
        }
        if (!trigger_elimination) {
            reset_timer_ -= dt > 0.0 ? dt : 0.0;
            if (reset_timer_ <= 0.0) trigger_timer = true;
        }
    }
    if (!enabled && !trigger_elimination && !trigger_timer) return false;
    if (trigger_elimination) {
        return ResetArena("elimination");
    }
    if (trigger_timer) {
        return ResetArena("auto_reset");
    }
    return false;
}

bool Arena1v1Manager::ResetArena(const char* reason) {
    Arena1v1Settings settings{};
    {
        std::lock_guard<std::mutex> lock(mtx_);
        if (!settings_.enabled) return false;
        settings = settings_;
        reset_timer_ = static_cast<double>(settings_.auto_reset_seconds);
        ++reset_count_;
        last_reset_reason_ = (reason != nullptr && reason[0] != '\0') ? reason : "manual";
        applied_ = true;
    }

    ApplyUnlimitedFlags(settings);

#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (ref.IsInitialized()) {
        const uint8_t enabled = 1;
        const uint32_t seconds = settings.auto_reset_seconds;
        if (ProjectR::UE5::UObject* gm = ref.FindObjectByFullName("FortGameModeAthena")) {
            (void)ref.WritePropertyBytes(gm, "bArena1v1Active", &enabled, sizeof(enabled));
            (void)ref.WritePropertyBytes(gm, "ArenaAutoResetSeconds", &seconds, sizeof(seconds));
            (void)ref.InvokeNamedFunction(gm, "ResetArenaTimer");
            if (settings.build_reset) {
                (void)ref.InvokeNamedFunction(gm, "ResetArenaBuilds");
            }
        }
        if (ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena")) {
            if (settings.build_reset) {
                (void)ref.InvokeNamedFunction(pc, "ResetArenaBuilds");
                (void)ref.InvokeNamedFunction(pc, "ClearArenaBuilds");
            }
            (void)ref.InvokeNamedFunction(pc, "ApplyArenaLoadout");
        }
        if (ProjectR::UE5::UObject* ps = ref.FindObjectByFullName("FortPlayerStateAthena")) {
            const uint8_t flag = 1;
            (void)ref.WritePropertyBytes(ps, "bArena1v1", &flag, sizeof(flag));
            (void)ref.InvokeNamedFunction(ps, "ApplyArenaLoadout");
        }
    }
#endif
    return true;
}

uint32_t Arena1v1Manager::ResetCount() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return reset_count_;
}

double Arena1v1Manager::SecondsUntilReset() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return reset_timer_ > 0.0 ? reset_timer_ : 0.0;
}

std::string Arena1v1Manager::LastResetReason() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return last_reset_reason_;
}

void Arena1v1Manager::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    settings_ = Arena1v1Settings{};
    last_eliminations_ = 0;
    reset_timer_ = 0.0;
    refresh_timer_ = 0.0;
    reset_count_ = 0;
    last_reset_reason_.clear();
    applied_ = false;
}

} // namespace ProjectR::Server
