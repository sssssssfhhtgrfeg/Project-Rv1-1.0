#pragma once

#include <cstdint>
#include <mutex>
#include <string>

namespace ProjectR::Server {

// Settings for custom 1v1 arenas. The backend writes
// ProjectR_Data/arena_1v1_settings.json from POST /api/projectr/arena/settings.
struct Arena1v1Settings {
    bool enabled = false;
    bool build_reset = true;
    bool reset_on_elimination = true;
    bool unlimited_mats = false;
    bool unlimited_ammo = false;
    uint32_t auto_reset_seconds = 30;
    std::string loadout = "1v1_shotgun";
};

// Parse the backend arena settings JSON. Missing keys keep their defaults.
Arena1v1Settings ParseArena1v1SettingsJson(const std::string& json);

// Read the settings file from disk. A missing or invalid file disables the arena.
Arena1v1Settings ReadArena1v1SettingsFile(const std::string& path);

// 1v1 arena auto-reset manager.
// Detects eliminations and the auto-reset timer, then resets player builds,
// reapplies the selected loadout and enables unlimited mats/ammo flags.
class Arena1v1Manager {
public:
    static Arena1v1Manager& Instance();

    // Re-reads ProjectR_Data/arena_1v1_settings.json.
    bool RefreshSettings();
    void ApplySettings(const Arena1v1Settings& settings);
    Arena1v1Settings Settings() const;
    bool IsActive() const;

    // Called once per server tick. `eliminations_total` is the running elimination
    // counter. Returns true when the arena reset on this tick.
    bool Tick(double dt, uint32_t eliminations_total);

    // Runs the arena reset: build reset, loadout selector and unlimited mats/ammo.
    bool ResetArena(const char* reason);
    uint32_t ResetCount() const;
    double SecondsUntilReset() const;
    std::string LastResetReason() const;
    void Reset();

    // Maps a loadout id to the arena loadout selector label.
    static std::string LoadoutItemFor(const std::string& loadout);
    static std::string SettingsPath();

private:
    Arena1v1Manager() = default;
    void ApplyUnlimitedFlags(const Arena1v1Settings& settings) const;

    mutable std::mutex mtx_;
    Arena1v1Settings settings_{};
    uint32_t last_eliminations_ = 0;
    double reset_timer_ = 0.0;
    double refresh_timer_ = 0.0;
    uint32_t reset_count_ = 0;
    std::string last_reset_reason_;
    bool applied_ = false;
};

} // namespace ProjectR::Server
