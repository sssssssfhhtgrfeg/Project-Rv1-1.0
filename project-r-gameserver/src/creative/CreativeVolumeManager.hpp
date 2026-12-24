#pragma once

#include "CreativeReflection.hpp"
#include <array>
#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace ProjectR::Creative {

enum class CreativeSessionMode : uint8_t {
    HubCreate = 0, // Playlist_PlaygroundV2
    PlayOnly = 1,  // Playlist_Creative_PlayOnly_40
};

enum class EVolumeState : uint8_t {
    Uninitialized = 0,
    Initializing = 1,
    Ready = 2,
    Saving = 3,
    PlayOnlyLocked = 4,
};

struct PlacedCreativeActorRecord {
    std::string actor_id;
    std::string asset_name;
    std::string class_path;
    std::string category = "creative_prop"; // playset_prefab | playset_gallery | device | creative_prop
    CreativeVec3 location{};
    CreativeRot3 rotation{};
    CreativeVec3 scale{1.0, 1.0, 1.0};
    uint32_t memory_cost = 25;
    bool collision_enabled = true;
    uint32_t grid_snap = 16;
    std::unordered_map<std::string, std::string> property_overrides;
    ProjectR::UE5::UObject* native_actor = nullptr;
};

struct CreativeVolumeBounds {
    CreativeVec3 center{};
    CreativeVec3 half_extents{10500.0, 10500.0, 12000.0};

    bool Contains(const CreativeVec3& pos) const noexcept {
        return pos.x >= (center.x - half_extents.x) && pos.x <= (center.x + half_extents.x) &&
               pos.y >= (center.y - half_extents.y) && pos.y <= (center.y + half_extents.y) &&
               pos.z >= (center.z - half_extents.z) && pos.z <= (center.z + half_extents.z);
    }
};

struct CreativeVolumeState {
    uint32_t volume_id = 0;
    std::string owner_account_id;
    uint8_t slot_index = 1;
    std::string island_code;
    std::string title;
    std::string template_id = "Athena_Creative_Meadow_01";
    EVolumeState state = EVolumeState::Uninitialized;
    bool can_edit = false;
    bool read_only = false;
    uint32_t current_memory = 0;
    uint32_t max_memory = 100000;
    CreativeVolumeBounds bounds{};
    std::unordered_set<std::string> edit_access_list;
    std::vector<PlacedCreativeActorRecord> placed_actors;
    ProjectR::UE5::UObject* native_volume = nullptr;
};

struct CreativePortalBinding {
    uint32_t portal_index = 0; // 0..15 (16 portals around Hub)
    bool portal_open = false;
    std::string owner_account_id;
    uint8_t active_slot_index = 1;
    std::string destination_code; // Optional XXXX-XXXX-XXXX mnemonic
    uint32_t linked_volume_id = 0;
    CreativeVec3 hub_location{};
    ProjectR::UE5::UObject* native_portal = nullptr;
};

class CreativeVolumeManager {
public:
    static constexpr uint32_t kMaxPortals = 16;
    static constexpr uint32_t kMaxMemoryBudget = 100000;

    static CreativeVolumeManager& Instance();

    void Reset();
    bool InitializeCreativeSession(const std::string& playlist_id,
                                   const std::string& build_version,
                                   const std::string& hub_owner_account_id);

    CreativeSessionMode SessionMode() const;
    bool IsHubActivated() const;
    const std::string& HubMapName() const;

    // Binds one of the 16 Hub portals to a connected player and their personal island slot (1..10)
    // or a 12-digit XXXX-XXXX-XXXX published island code.
    bool BindPortalToPlayerSlot(uint32_t portal_index,
                                const std::string& account_id,
                                uint8_t slot_index,
                                const std::string& island_code,
                                const std::string& template_id = "Athena_Creative_Meadow_01");

    bool SetPortalMnemonicDestination(uint32_t portal_index,
                                      const std::string& requester_account_id,
                                      const std::string& mnemonic_code);

    bool TeleportPlayerThroughPortal(const std::string& account_id, uint32_t portal_index);

    // Edit permission management (owner + authorized squad co-builders)
    bool GrantEditAccess(uint32_t volume_id, const std::string& requester_id, const std::string& target_account_id);
    bool RevokeEditAccess(uint32_t volume_id, const std::string& requester_id, const std::string& target_account_id);
    bool CanPlayerEditVolume(uint32_t volume_id, const std::string& account_id) const;

    // Grants or strips WID_CreativeTool based on volume entry & permission state.
    bool OnPlayerEnterVolume(const std::string& account_id, uint32_t volume_id);
    bool OnPlayerExitVolume(const std::string& account_id, uint32_t volume_id);
    bool PlayerHasCreativePhone(const std::string& account_id) const;

    bool IsLocationInsideVolume(uint32_t volume_id, const CreativeVec3& location) const;

    // Actor & memory accounting on a volume
    bool AddActorToVolume(uint32_t volume_id, PlacedCreativeActorRecord record, std::string& out_error);
    bool UpdateActorInVolume(uint32_t volume_id,
                             const std::string& actor_id,
                             const CreativeVec3& new_loc,
                             const CreativeRot3& new_rot,
                             const CreativeVec3& new_scale,
                             bool collision_enabled,
                             uint32_t grid_snap,
                             std::string& out_error);
    bool DeleteActorFromVolume(uint32_t volume_id, const std::string& actor_id);
    uint32_t GetVolumeMemoryUsage(uint32_t volume_id) const;
    bool GetVolumeSnapshot(uint32_t volume_id, CreativeVolumeState& out_state) const;
    std::vector<CreativePortalBinding> ListPortals() const;
    uint32_t FindVolumeForPlayer(const std::string& account_id) const;

    // Replace all actors (used by PreGame snapshot restore and persistence load)
    bool RestoreVolumeActors(uint32_t volume_id, const std::vector<PlacedCreativeActorRecord>& actors);

private:
    CreativeVolumeManager() = default;
    void SyncVolumeMemoryToEngine(const CreativeVolumeState& vol);

    mutable std::mutex mtx_;
    CreativeSessionMode session_mode_ = CreativeSessionMode::HubCreate;
    bool hub_activated_ = false;
    std::string hub_map_name_ = "Athena_Creative_Hub";
    std::array<CreativePortalBinding, kMaxPortals> portals_{};
    std::unordered_map<uint32_t, CreativeVolumeState> volumes_;
    std::unordered_map<std::string, uint32_t> player_active_volume_;
    std::unordered_set<std::string> players_with_phone_;
};

} // namespace ProjectR::Creative
