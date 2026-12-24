#pragma once

#include "CreativeVolumeManager.hpp"
#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>

namespace ProjectR::Creative {

struct CreativePlayerMovementState {
    bool is_flying = false;
    bool no_clip = false; // Creative Phase
    uint32_t grid_snap_uu = 16;
    bool collision_enabled = true;
};

struct PhoneActionResult {
    bool ok = false;
    std::string reason;
    std::string actor_id;
    uint32_t new_volume_memory = 0;
};

class CreativePhoneHandler {
public:
    static CreativePhoneHandler& Instance();

    void Reset();

    // Double-jump flight & phase toggle when player holds WID_CreativeTool + edit permissions.
    bool HandleDoubleJumpFlightToggle(const std::string& account_id, uint32_t volume_id);
    bool HandleTogglePhase(const std::string& account_id, uint32_t volume_id, bool enable_phase);
    CreativePlayerMovementState GetMovementState(const std::string& account_id) const;

    // Server RPC handlers corresponding to AFortWeap_EditingTool / AFortCreativeMoveTool
    PhoneActionResult ServerSpawnCreativeProp(const std::string& account_id,
                                              uint32_t volume_id,
                                              const std::string& asset_name,
                                              const std::string& class_path,
                                              const CreativeVec3& location,
                                              const CreativeRot3& rotation,
                                              const CreativeVec3& scale,
                                              uint32_t memory_cost,
                                              bool collision_enabled,
                                              uint32_t grid_snap_uu);

    PhoneActionResult ServerMoveActors(const std::string& account_id,
                                       uint32_t volume_id,
                                       const std::vector<std::string>& actor_ids,
                                       const CreativeVec3& delta_location,
                                       const CreativeRot3& delta_rotation,
                                       uint32_t grid_snap_uu);

    PhoneActionResult ServerDuplicateActors(const std::string& account_id,
                                            uint32_t volume_id,
                                            const std::vector<std::string>& actor_ids,
                                            const CreativeVec3& offset);

    PhoneActionResult ServerUpdateActorTransform(const std::string& account_id,
                                                 uint32_t volume_id,
                                                 const std::string& actor_id,
                                                 const CreativeVec3& location,
                                                 const CreativeRot3& rotation,
                                                 const CreativeVec3& scale,
                                                 bool collision_enabled,
                                                 uint32_t grid_snap_uu);

    PhoneActionResult ServerDeleteActors(const std::string& account_id,
                                         uint32_t volume_id,
                                         const std::vector<std::string>& actor_ids);

    // Playset Grenade / Playset Spawner (Prefabs, Galleries, Terrain, Primitives)
    PhoneActionResult ServerSpawnPlayset(const std::string& account_id,
                                         uint32_t volume_id,
                                         const std::string& playset_asset_name,
                                         const std::string& class_path,
                                         const CreativeVec3& spawn_location,
                                         const CreativeRot3& spawn_rotation,
                                         uint32_t memory_cost = 1200);

private:
    CreativePhoneHandler() = default;
    CreativeVec3 ApplyGridSnap(const CreativeVec3& v, uint32_t grid_snap_uu) const noexcept;
    CreativeVec3 ClampScale(const CreativeVec3& s) const noexcept;

    mutable std::mutex mtx_;
    uint64_t next_actor_seq_ = 1;
    std::unordered_map<std::string, CreativePlayerMovementState> movement_states_;
};

} // namespace ProjectR::Creative
