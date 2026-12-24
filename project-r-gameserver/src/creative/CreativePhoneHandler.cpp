#include "CreativePhoneHandler.hpp"

#include <algorithm>
#include <cmath>
#include <sstream>

namespace ProjectR::Creative {

CreativePhoneHandler& CreativePhoneHandler::Instance() {
    static CreativePhoneHandler inst;
    return inst;
}

void CreativePhoneHandler::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    next_actor_seq_ = 1;
    movement_states_.clear();
}

CreativeVec3 CreativePhoneHandler::ApplyGridSnap(const CreativeVec3& v, uint32_t grid_snap_uu) const noexcept {
    if (grid_snap_uu <= 1) return v;
    const double step = static_cast<double>(grid_snap_uu);
    return {
        std::round(v.x / step) * step,
        std::round(v.y / step) * step,
        std::round(v.z / step) * step,
    };
}

CreativeVec3 CreativePhoneHandler::ClampScale(const CreativeVec3& s) const noexcept {
    return {
        std::clamp(s.x, 0.1, 10.0),
        std::clamp(s.y, 0.1, 10.0),
        std::clamp(s.z, 0.1, 10.0),
    };
}

bool CreativePhoneHandler::HandleDoubleJumpFlightToggle(const std::string& account_id, uint32_t volume_id) {
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id) || !vm.PlayerHasCreativePhone(account_id)) {
        return false;
    }

    bool flying_now = false;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        auto& st = movement_states_[account_id];
        st.is_flying = !st.is_flying;
        if (!st.is_flying) {
            st.no_clip = false;
        }
        flying_now = st.is_flying;
    }

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* pawn = bridge.ResolveObject("FortPlayerPawnAthena")) {
        (void)bridge.WriteBool(pawn, "bIsFlying", flying_now);
        if (!flying_now) {
            (void)bridge.WriteBool(pawn, "bNoClip", false);
        }
    }
    return true;
}

bool CreativePhoneHandler::HandleTogglePhase(const std::string& account_id,
                                             uint32_t volume_id,
                                             bool enable_phase) {
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id) || !vm.PlayerHasCreativePhone(account_id)) {
        return false;
    }
    {
        std::lock_guard<std::mutex> lock(mtx_);
        auto& st = movement_states_[account_id];
        st.no_clip = enable_phase;
        if (enable_phase) {
            st.is_flying = true;
        }
    }
    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* pawn = bridge.ResolveObject("FortPlayerPawnAthena")) {
        (void)bridge.WriteBool(pawn, "bIsFlying", true);
        (void)bridge.WriteBool(pawn, "bNoClip", enable_phase);
    }
    return true;
}

CreativePlayerMovementState CreativePhoneHandler::GetMovementState(const std::string& account_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = movement_states_.find(account_id);
    return (it != movement_states_.end()) ? it->second : CreativePlayerMovementState{};
}

PhoneActionResult CreativePhoneHandler::ServerSpawnCreativeProp(const std::string& account_id,
                                                                  uint32_t volume_id,
                                                                  const std::string& asset_name,
                                                                  const std::string& class_path,
                                                                  const CreativeVec3& location,
                                                                  const CreativeRot3& rotation,
                                                                  const CreativeVec3& scale,
                                                                  uint32_t memory_cost,
                                                                  bool collision_enabled,
                                                                  uint32_t grid_snap_uu) {
    PhoneActionResult res{};
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id)) {
        res.reason = "edit_permission_denied";
        return res;
    }
    if (asset_name.empty()) {
        res.reason = "invalid_asset_name";
        return res;
    }

    uint64_t seq = 0;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        seq = next_actor_seq_++;
    }
    std::ostringstream id_buf;
    id_buf << "actor_" << volume_id << "_" << seq;

    PlacedCreativeActorRecord rec{};
    rec.actor_id = id_buf.str();
    rec.asset_name = asset_name;
    rec.class_path = class_path.empty() ? ("/Game/Creative/Props/" + asset_name + "." + asset_name + "_C") : class_path;
    rec.category = (asset_name.rfind("CP_Device_", 0) == 0 || asset_name.rfind("B_Device_", 0) == 0)
                       ? "device"
                       : "creative_prop";
    rec.location = ApplyGridSnap(location, grid_snap_uu);
    rec.rotation = rotation;
    rec.scale = ClampScale(scale);
    rec.memory_cost = std::max<uint32_t>(1, memory_cost);
    rec.collision_enabled = collision_enabled;
    rec.grid_snap = grid_snap_uu;

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* editing_tool = bridge.ResolveObject("FortWeap_EditingTool")) {
        (void)bridge.SafeProcessEvent(editing_tool, "ServerSpawnCreativeProp");
    }

    std::string err;
    if (!vm.AddActorToVolume(volume_id, rec, err)) {
        res.reason = err;
        return res;
    }

    res.ok = true;
    res.reason = "spawned";
    res.actor_id = rec.actor_id;
    res.new_volume_memory = vm.GetVolumeMemoryUsage(volume_id);
    return res;
}

PhoneActionResult CreativePhoneHandler::ServerMoveActors(const std::string& account_id,
                                                           uint32_t volume_id,
                                                           const std::vector<std::string>& actor_ids,
                                                           const CreativeVec3& delta_location,
                                                           const CreativeRot3& delta_rotation,
                                                           uint32_t grid_snap_uu) {
    PhoneActionResult res{};
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id)) {
        res.reason = "edit_permission_denied";
        return res;
    }

    CreativeVolumeState snap{};
    if (!vm.GetVolumeSnapshot(volume_id, snap)) {
        res.reason = "volume_not_found";
        return res;
    }

    for (const auto& target_id : actor_ids) {
        for (const auto& actor : snap.placed_actors) {
            if (actor.actor_id != target_id) continue;
            CreativeVec3 moved{
                actor.location.x + delta_location.x,
                actor.location.y + delta_location.y,
                actor.location.z + delta_location.z,
            };
            moved = ApplyGridSnap(moved, grid_snap_uu);
            CreativeRot3 rotated{
                actor.rotation.pitch + delta_rotation.pitch,
                actor.rotation.yaw + delta_rotation.yaw,
                actor.rotation.roll + delta_rotation.roll,
            };
            std::string err;
            if (!vm.UpdateActorInVolume(volume_id, target_id, moved, rotated, actor.scale,
                                        actor.collision_enabled, grid_snap_uu, err)) {
                res.reason = err;
                return res;
            }
        }
    }

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* move_tool = bridge.ResolveObject("FortCreativeMoveTool")) {
        (void)bridge.SafeProcessEvent(move_tool, "ServerMoveActors");
    }

    res.ok = true;
    res.reason = "moved";
    res.new_volume_memory = vm.GetVolumeMemoryUsage(volume_id);
    return res;
}

PhoneActionResult CreativePhoneHandler::ServerDuplicateActors(const std::string& account_id,
                                                                uint32_t volume_id,
                                                                const std::vector<std::string>& actor_ids,
                                                                const CreativeVec3& offset) {
    PhoneActionResult res{};
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id)) {
        res.reason = "edit_permission_denied";
        return res;
    }

    CreativeVolumeState snap{};
    if (!vm.GetVolumeSnapshot(volume_id, snap)) {
        res.reason = "volume_not_found";
        return res;
    }

    std::string last_created;
    for (const auto& source_id : actor_ids) {
        for (const auto& actor : snap.placed_actors) {
            if (actor.actor_id != source_id) continue;
            uint64_t seq = 0;
            {
                std::lock_guard<std::mutex> lock(mtx_);
                seq = next_actor_seq_++;
            }
            PlacedCreativeActorRecord dup = actor;
            std::ostringstream id_buf;
            id_buf << "actor_" << volume_id << "_" << seq;
            dup.actor_id = id_buf.str();
            dup.location.x += offset.x;
            dup.location.y += offset.y;
            dup.location.z += offset.z;
            std::string err;
            if (!vm.AddActorToVolume(volume_id, dup, err)) {
                res.reason = err;
                return res;
            }
            last_created = dup.actor_id;
        }
    }

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* move_tool = bridge.ResolveObject("FortCreativeMoveTool")) {
        (void)bridge.SafeProcessEvent(move_tool, "ServerDuplicateActors");
    }

    res.ok = true;
    res.reason = "duplicated";
    res.actor_id = last_created;
    res.new_volume_memory = vm.GetVolumeMemoryUsage(volume_id);
    return res;
}

PhoneActionResult CreativePhoneHandler::ServerUpdateActorTransform(const std::string& account_id,
                                                                     uint32_t volume_id,
                                                                     const std::string& actor_id,
                                                                     const CreativeVec3& location,
                                                                     const CreativeRot3& rotation,
                                                                     const CreativeVec3& scale,
                                                                     bool collision_enabled,
                                                                     uint32_t grid_snap_uu) {
    PhoneActionResult res{};
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id)) {
        res.reason = "edit_permission_denied";
        return res;
    }

    std::string err;
    const CreativeVec3 snapped = ApplyGridSnap(location, grid_snap_uu);
    const CreativeVec3 clamped_scale = ClampScale(scale);
    if (!vm.UpdateActorInVolume(volume_id, actor_id, snapped, rotation, clamped_scale,
                                collision_enabled, grid_snap_uu, err)) {
        res.reason = err;
        return res;
    }

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* editing_tool = bridge.ResolveObject("FortWeap_EditingTool")) {
        (void)bridge.SafeProcessEvent(editing_tool, "ServerUpdateActorTransform");
    }

    res.ok = true;
    res.reason = "updated";
    res.actor_id = actor_id;
    res.new_volume_memory = vm.GetVolumeMemoryUsage(volume_id);
    return res;
}

PhoneActionResult CreativePhoneHandler::ServerDeleteActors(const std::string& account_id,
                                                             uint32_t volume_id,
                                                             const std::vector<std::string>& actor_ids) {
    PhoneActionResult res{};
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id)) {
        res.reason = "edit_permission_denied";
        return res;
    }

    for (const auto& id : actor_ids) {
        (void)vm.DeleteActorFromVolume(volume_id, id);
    }

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* editing_tool = bridge.ResolveObject("FortWeap_EditingTool")) {
        (void)bridge.SafeProcessEvent(editing_tool, "ServerDeleteActors");
    }

    res.ok = true;
    res.reason = "deleted";
    res.new_volume_memory = vm.GetVolumeMemoryUsage(volume_id);
    return res;
}

PhoneActionResult CreativePhoneHandler::ServerSpawnPlayset(const std::string& account_id,
                                                             uint32_t volume_id,
                                                             const std::string& playset_asset_name,
                                                             const std::string& class_path,
                                                             const CreativeVec3& spawn_location,
                                                             const CreativeRot3& spawn_rotation,
                                                             uint32_t memory_cost) {
    PhoneActionResult res{};
    auto& vm = CreativeVolumeManager::Instance();
    if (!vm.CanPlayerEditVolume(volume_id, account_id)) {
        res.reason = "edit_permission_denied";
        return res;
    }
    if (playset_asset_name.empty()) {
        res.reason = "invalid_playset";
        return res;
    }

    const bool is_gallery = (playset_asset_name.rfind("PG_", 0) == 0);
    uint64_t seq = 0;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        seq = next_actor_seq_++;
    }
    std::ostringstream id_buf;
    id_buf << "playset_" << volume_id << "_" << seq;

    PlacedCreativeActorRecord rec{};
    rec.actor_id = id_buf.str();
    rec.asset_name = playset_asset_name;
    rec.class_path = class_path.empty()
                         ? (std::string(is_gallery ? "/Game/Creative/Playsets/Galleries/" : "/Game/Creative/Playsets/Prefabs/") +
                            playset_asset_name + "." + playset_asset_name)
                         : class_path;
    rec.category = is_gallery ? "playset_gallery" : "playset_prefab";
    rec.location = ApplyGridSnap(spawn_location, 512);
    rec.rotation = spawn_rotation;
    rec.scale = {1.0, 1.0, 1.0};
    rec.memory_cost = std::max<uint32_t>(1, memory_cost);
    rec.collision_enabled = true;
    rec.grid_snap = 512;

    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* playset = bridge.ResolveObject(playset_asset_name.c_str())) {
        (void)bridge.SafeProcessEvent(playset, "SpawnPlayset");
    }

    std::string err;
    if (!vm.AddActorToVolume(volume_id, rec, err)) {
        res.reason = err;
        return res;
    }

    res.ok = true;
    res.reason = "playset_spawned";
    res.actor_id = rec.actor_id;
    res.new_volume_memory = vm.GetVolumeMemoryUsage(volume_id);
    return res;
}

} // namespace ProjectR::Creative
