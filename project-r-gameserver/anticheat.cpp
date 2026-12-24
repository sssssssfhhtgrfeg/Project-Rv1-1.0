#include "ue5_reflection.hpp"
#include "gameplay_data.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <mutex>
#include <unordered_map>
#include <unordered_set>

namespace ProjectR::Server {

namespace {
constexpr double kMaxValidSpeedUnitsPerSec = 2400.0; // Accounts for sprinting, shockwaves, and vehicles
std::atomic<uint64_t> g_violations{0};
std::mutex g_state_mtx;
std::unordered_set<std::string> g_whitelisted_admins;

struct PlayerShieldRecord {
    ProjectR::UE5::FVector last_valid_pos{};
    double last_move_time = 0.0;
    uint64_t shield_tick = 0;
    bool has_valid_position = false;
};

std::unordered_map<std::string, PlayerShieldRecord> g_player_records;

inline ProjectR::Gameplay::Vec3 ToGameplayVec(const ProjectR::UE5::FVector& v) {
    return {v.X, v.Y, v.Z};
}

inline bool IsValidWorldVector(const ProjectR::UE5::FVector& v) {
    return ProjectR::Gameplay::IsFiniteWorldPos(ToGameplayVec(v));
}
} // namespace

ServerShield& ServerShield::Instance() {
    static ServerShield inst;
    return inst;
}

bool ConstantTimeEquals(const std::string& a, const std::string& b) {
    const size_t max_len = a.size() > b.size() ? a.size() : b.size();
    unsigned char diff = static_cast<unsigned char>(a.size() ^ b.size());
    for (size_t i = 0; i < max_len; ++i) {
        const unsigned char ca = i < a.size() ? static_cast<unsigned char>(a[i]) : 0;
        const unsigned char cb = i < b.size() ? static_cast<unsigned char>(b[i]) : 0;
        diff |= static_cast<unsigned char>(ca ^ cb);
    }
    return diff == 0 && !a.empty();
}

std::string ReadAdminSecretEnv() {
    char buf[512] = {};
    const DWORD len = GetEnvironmentVariableA("PROJECTR_ADMIN_SECRET", buf, static_cast<DWORD>(sizeof(buf)));
    if (len == 0 || len >= sizeof(buf)) {
        return {};
    }
    return std::string(buf, len);
}

bool ServerShield::AuthorizeAdminSecret(const std::string& secret) {
    const std::string expected = ReadAdminSecretEnv();
    if (expected.empty() || !ConstantTimeEquals(secret, expected)) {
        return false;
    }
    std::lock_guard<std::mutex> lock(g_state_mtx);
    g_whitelisted_admins.insert("ProjectR_OfflineUser");
    return true;
}

// Re-Hello defense (PR #33): never wipe has_valid_position for an already-connected
// player; keep the server-authoritative position as the baseline.
ProjectR::UE5::FVector ServerShield::HandlePlayerHello(const std::string& player_id,
                                                       const ProjectR::UE5::FVector& server_spawn,
                                                       double now_seconds) {
    std::lock_guard<std::mutex> lock(g_state_mtx);
    auto& rec = g_player_records[player_id];
    if (rec.has_valid_position) {
        return rec.last_valid_pos;
    }
    const ProjectR::UE5::FVector safe_spawn = IsValidWorldVector(server_spawn)
                                                  ? server_spawn
                                                  : ProjectR::UE5::FVector{};
    rec.last_valid_pos = safe_spawn;
    rec.last_move_time = now_seconds;
    rec.has_valid_position = true;
    ++rec.shield_tick;
    return rec.last_valid_pos;
}

// Atomic position + LastMoveTime sync with monotonic tick guard (PR #33):
// rejects NaN/OOB coords and stale ticks so out-of-order updates cannot overwrite newer state.
bool ServerShield::SyncAuthoritativePosition(const std::string& player_id,
                                             const ProjectR::UE5::FVector& pos,
                                             double now_seconds,
                                             uint64_t tick) {
    if (!IsValidWorldVector(pos)) {
        g_violations.fetch_add(1);
        return false;
    }
    std::lock_guard<std::mutex> lock(g_state_mtx);
    auto& rec = g_player_records[player_id];
    if (rec.has_valid_position && tick < rec.shield_tick) {
        return false;
    }
    rec.last_valid_pos = pos;
    rec.last_move_time = now_seconds;
    rec.shield_tick = tick;
    rec.has_valid_position = true;
    return true;
}

bool ServerShield::ApproveRespawn(const std::string& player_id,
                                  const ProjectR::UE5::FVector& server_spawn,
                                  double now_seconds,
                                  uint64_t tick) {
    if (!IsValidWorldVector(server_spawn)) {
        g_violations.fetch_add(1);
        return false;
    }
    std::lock_guard<std::mutex> lock(g_state_mtx);
    auto& rec = g_player_records[player_id];
    if (rec.has_valid_position && tick < rec.shield_tick) {
        return false;
    }
    rec.last_valid_pos = server_spawn;
    rec.last_move_time = now_seconds;
    rec.shield_tick = tick;
    rec.has_valid_position = true;
    return true;
}

bool ServerShield::ValidateAuthoritativeStep(const std::string& player_id,
                                             const ProjectR::UE5::FVector& next_pos,
                                             double now_seconds,
                                             uint64_t tick) {
    if (!IsValidWorldVector(next_pos)) {
        g_violations.fetch_add(1);
        return false;
    }

    std::lock_guard<std::mutex> lock(g_state_mtx);
    if (g_whitelisted_admins.contains(player_id)) {
        auto& rec = g_player_records[player_id];
        if (!rec.has_valid_position || tick >= rec.shield_tick) {
            rec.last_valid_pos = next_pos;
            rec.last_move_time = now_seconds;
            rec.shield_tick = tick;
            rec.has_valid_position = true;
        }
        return true;
    }

    auto& rec = g_player_records[player_id];
    if (!rec.has_valid_position) {
        rec.last_valid_pos = next_pos;
        rec.last_move_time = now_seconds;
        rec.shield_tick = tick;
        rec.has_valid_position = true;
        return true;
    }
    if (tick < rec.shield_tick) {
        return false;
    }
    const double dt = std::max(0.001, now_seconds - rec.last_move_time);
    const double dx = next_pos.X - rec.last_valid_pos.X;
    const double dy = next_pos.Y - rec.last_valid_pos.Y;
    const double dz = next_pos.Z - rec.last_valid_pos.Z;
    const double speed = std::sqrt(dx * dx + dy * dy + dz * dz) / dt;
    if (!std::isfinite(speed) || speed > kMaxValidSpeedUnitsPerSec) {
        g_violations.fetch_add(1);
        return false;
    }
    rec.last_valid_pos = next_pos;
    rec.last_move_time = now_seconds;
    rec.shield_tick = tick;
    return true;
}

bool ServerShield::ValidatePlayerMovement(const std::string& player_id,
                                          const ProjectR::UE5::FVector& prev_pos,
                                          const ProjectR::UE5::FVector& next_pos,
                                          double delta_seconds) {
    if (!IsValidWorldVector(prev_pos) || !IsValidWorldVector(next_pos)) {
        g_violations.fetch_add(1);
        return false;
    }
    {
        std::lock_guard<std::mutex> lock(g_state_mtx);
        if (g_whitelisted_admins.contains(player_id)) {
            return true;
        }
    }

    if (!std::isfinite(delta_seconds) || delta_seconds <= 0.0001) return false;
    const double dx = next_pos.X - prev_pos.X;
    const double dy = next_pos.Y - prev_pos.Y;
    const double dz = next_pos.Z - prev_pos.Z;
    const double dist = std::sqrt(dx * dx + dy * dy + dz * dz);
    const double speed = dist / delta_seconds;

    if (!std::isfinite(speed) || speed > kMaxValidSpeedUnitsPerSec) {
        g_violations.fetch_add(1);
        return false;
    }
    return true;
}

bool ServerShield::ValidateFireRate(const std::string& player_id,
                                    double seconds_since_last_shot,
                                    double min_weapon_interval) {
    if (!std::isfinite(seconds_since_last_shot) || !std::isfinite(min_weapon_interval) ||
        min_weapon_interval <= 0.0) {
        g_violations.fetch_add(1);
        return false;
    }
    {
        std::lock_guard<std::mutex> lock(g_state_mtx);
        if (g_whitelisted_admins.contains(player_id)) {
            return true;
        }
    }

    if (seconds_since_last_shot + 0.015 < min_weapon_interval) {
        g_violations.fetch_add(1);
        return false;
    }
    return true;
}

bool ServerShield::ValidateFireRateForWeapon(const std::string& player_id,
                                             const std::string& weapon_id,
                                             double seconds_since_last_shot) {
    const double min_interval = ProjectR::Gameplay::MinFireIntervalForWeapon(weapon_id);
    return ValidateFireRate(player_id, seconds_since_last_shot, min_interval);
}

bool ServerShield::GetLastKnownPosition(const std::string& player_id,
                                        ProjectR::UE5::FVector& out_pos,
                                        double& out_last_move_time,
                                        uint64_t& out_tick) const {
    std::lock_guard<std::mutex> lock(g_state_mtx);
    const auto it = g_player_records.find(player_id);
    if (it == g_player_records.end() || !it->second.has_valid_position) {
        return false;
    }
    out_pos = it->second.last_valid_pos;
    out_last_move_time = it->second.last_move_time;
    out_tick = it->second.shield_tick;
    return true;
}

uint64_t ServerShield::BlockedViolations() const {
    return g_violations.load();
}

} // namespace ProjectR::Server
