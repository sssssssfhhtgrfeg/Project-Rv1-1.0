#pragma once

#include "ue5_reflection.hpp"
#include <cstdint>
#include <mutex>
#include <string>

namespace ProjectR::Server {

// Fortnite Infinite (v44.10+) cross-match handoff.
// A Battle Royale win serializes the winner's WorldInventory, signs the payload
// with HMAC-SHA256 and posts it to POST /internal/match/infinite-state.
// On the next Barrier Bay drop the player returns as an Infinite with the saved
// loadout, an Infinite aura/status and Infinite-rarity loot + upgrade benches.
class InfiniteRoyaleManager {
public:
    static InfiniteRoyaleManager& Instance();

    // Called on a Battle Royale victory. Serializes the loadout and posts the signed state.
    bool RecordWin(const std::string& account_id,
                   const std::string& match_id,
                   const std::string& playlist_id);

    // Pulls GET /api/projectr/infinite/state into the local cache.
    bool RefreshState();

    // Applies the Infinite state to the live world (aura, status, Infinite rarity, benches).
    bool ApplyInfiniteState(const ProjectR::UE5::EraCapabilities& caps);

    bool IsInfinite() const;
    uint32_t InfiniteLevel() const;
    std::string LastLoadoutJson() const;
    void Reset();

private:
    InfiniteRoyaleManager() = default;

    mutable std::mutex mtx_;
    bool is_infinite_ = false;
    uint32_t infinite_level_ = 0;
    bool applied_ = false;
    std::string last_loadout_json_ = "{}";
};

// Exposed for unit tests.
std::string InfiniteHmacSha256Hex(const std::string& key, const std::string& message);

} // namespace ProjectR::Server
