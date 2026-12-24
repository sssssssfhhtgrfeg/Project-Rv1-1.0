#include "CreativeVolumeManager.hpp"

#include <algorithm>
#include <cmath>

namespace ProjectR::Creative {

namespace {
constexpr double kPi = 3.14159265358979323846;
}

CreativeVolumeManager& CreativeVolumeManager::Instance() {
    static CreativeVolumeManager inst;
    return inst;
}

void CreativeVolumeManager::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    session_mode_ = CreativeSessionMode::HubCreate;
    hub_activated_ = false;
    hub_map_name_ = "Athena_Creative_Hub";
    portals_ = {};
    volumes_.clear();
    player_active_volume_.clear();
    players_with_phone_.clear();
}

bool CreativeVolumeManager::InitializeCreativeSession(const std::string& playlist_id,
                                                      const std::string& build_version,
                                                      const std::string& hub_owner_account_id) {
    auto& bridge = CreativeReflectionBridge::Instance();
    bridge.InitializeForBuild(build_version);

    std::lock_guard<std::mutex> lock(mtx_);
    const bool play_only = (playlist_id.find("PlayOnly") != std::string::npos);
    session_mode_ = play_only ? CreativeSessionMode::PlayOnly : CreativeSessionMode::HubCreate;
    hub_map_name_ = (bridge.MajorVersion() >= 19) ? "Creative_Hub_Island" : "Athena_Creative_Hub";
    hub_activated_ = true;
    volumes_.clear();
    player_active_volume_.clear();
    players_with_phone_.clear();

    // Arrange 16 portals around the Creative Hub plaza and pre-populate native pointers if loaded.
    for (uint32_t i = 0; i < kMaxPortals; ++i) {
        const double angle = (static_cast<double>(i) / static_cast<double>(kMaxPortals)) * (2.0 * kPi);
        CreativePortalBinding binding{};
        binding.portal_index = i;
        binding.portal_open = false;
        binding.hub_location = {std::cos(angle) * 2400.0, std::sin(angle) * 2400.0, 200.0};
        binding.native_portal = bridge.ResolveObject("FortAthenaCreativePortal");
        portals_[i] = std::move(binding);
    }

    if (ProjectR::UE5::UObject* gm = bridge.ResolveObject("FortGameModeAthena")) {
        const bool is_play_only = (session_mode_ == CreativeSessionMode::PlayOnly);
        (void)bridge.WriteBool(gm, "bCreativePlayOnly", is_play_only);
        (void)bridge.SafeProcessEvent(gm, "InitializeCreativeHub");
    }

    if (!hub_owner_account_id.empty()) {
        // Pre-bind slot 1 for the host player on portal 0.
        CreativePortalBinding& host_portal = portals_[0];
        host_portal.owner_account_id = hub_owner_account_id;
        host_portal.active_slot_index = 1;
        host_portal.portal_open = true;
        host_portal.linked_volume_id = 1;

        CreativeVolumeState vol{};
        vol.volume_id = 1;
        vol.owner_account_id = hub_owner_account_id;
        vol.slot_index = 1;
        vol.island_code = "0001-0001-0001";
        vol.title = "Creative Island 1";
        vol.state = play_only ? EVolumeState::PlayOnlyLocked : EVolumeState::Ready;
        vol.read_only = play_only;
        vol.can_edit = !play_only;
        vol.max_memory = kMaxMemoryBudget;
        vol.bounds.center = {20000.0, 0.0, 0.0};
        vol.bounds.half_extents = {10500.0, 10500.0, 12000.0};
        vol.edit_access_list.insert(hub_owner_account_id);
        vol.native_volume = bridge.ResolveObject("FortCreativeVolume");
        SyncVolumeMemoryToEngine(vol);
        volumes_[1] = std::move(vol);
    }
    return true;
}

CreativeSessionMode CreativeVolumeManager::SessionMode() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return session_mode_;
}

bool CreativeVolumeManager::IsHubActivated() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return hub_activated_;
}

const std::string& CreativeVolumeManager::HubMapName() const {
    return hub_map_name_;
}

bool CreativeVolumeManager::BindPortalToPlayerSlot(uint32_t portal_index,
                                                   const std::string& account_id,
                                                   uint8_t slot_index,
                                                   const std::string& island_code,
                                                   const std::string& template_id) {
    if (portal_index >= kMaxPortals || account_id.empty()) return false;
    const uint8_t clamped_slot = std::clamp<uint8_t>(slot_index, 1, 10);

    std::lock_guard<std::mutex> lock(mtx_);
    const uint32_t volume_id = portal_index + 1;
    auto& bridge = CreativeReflectionBridge::Instance();

    CreativePortalBinding& portal = portals_[portal_index];
    portal.owner_account_id = account_id;
    portal.active_slot_index = clamped_slot;
    portal.destination_code = island_code;
    portal.linked_volume_id = volume_id;
    portal.portal_open = true;

    const bool read_only = (session_mode_ == CreativeSessionMode::PlayOnly);
    CreativeVolumeState& vol = volumes_[volume_id];
    vol.volume_id = volume_id;
    vol.owner_account_id = account_id;
    vol.slot_index = clamped_slot;
    vol.island_code = island_code;
    vol.template_id = template_id.empty() ? "Athena_Creative_Meadow_01" : template_id;
    vol.state = read_only ? EVolumeState::PlayOnlyLocked : EVolumeState::Ready;
    vol.read_only = read_only;
    vol.can_edit = !read_only;
    vol.max_memory = kMaxMemoryBudget;
    // Place each personal island volume at a spacious grid slot outside the Hub plaza.
    vol.bounds.center = {25000.0 * static_cast<double>(volume_id), 0.0, 0.0};
    vol.bounds.half_extents = {10500.0, 10500.0, 12000.0};
    vol.edit_access_list.insert(account_id);
    if (!vol.native_volume) {
        vol.native_volume = bridge.ResolveObject("FortCreativeVolume");
    }

    if (portal.native_portal) {
        (void)bridge.WriteBool(portal.native_portal, "bPortalOpen", true);
        if (vol.native_volume) {
            (void)bridge.WritePtr(portal.native_portal, "LinkedVolume", vol.native_volume);
        }
        (void)bridge.SafeProcessEvent(portal.native_portal, "UpdatePortalState");
    }

    SyncVolumeMemoryToEngine(vol);
    return true;
}

bool CreativeVolumeManager::SetPortalMnemonicDestination(uint32_t portal_index,
                                                         const std::string& requester_account_id,
                                                         const std::string& mnemonic_code) {
    if (portal_index >= kMaxPortals || mnemonic_code.size() != 14) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    CreativePortalBinding& portal = portals_[portal_index];
    if (!portal.owner_account_id.empty() && portal.owner_account_id != requester_account_id &&
        session_mode_ == CreativeSessionMode::HubCreate) {
        // Still allow hub creator or co-builders, reject hijacking another player's active portal.
        return false;
    }
    portal.destination_code = mnemonic_code;
    portal.portal_open = true;

    const uint32_t volume_id = portal.linked_volume_id ? portal.linked_volume_id : (portal_index + 1);
    portal.linked_volume_id = volume_id;
    CreativeVolumeState& vol = volumes_[volume_id];
    vol.volume_id = volume_id;
    vol.island_code = mnemonic_code;
    vol.read_only = true;
    vol.can_edit = false;
    vol.state = EVolumeState::PlayOnlyLocked;
    vol.bounds.center = {25000.0 * static_cast<double>(volume_id), 0.0, 0.0};
    vol.bounds.half_extents = {10500.0, 10500.0, 12000.0};
    SyncVolumeMemoryToEngine(vol);
    return true;
}

bool CreativeVolumeManager::TeleportPlayerThroughPortal(const std::string& account_id,
                                                        uint32_t portal_index) {
    if (account_id.empty() || portal_index >= kMaxPortals) return false;
    uint32_t volume_id = 0;
    ProjectR::UE5::UObject* native_portal = nullptr;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        const auto& portal = portals_[portal_index];
        if (!portal.portal_open || portal.linked_volume_id == 0) return false;
        volume_id = portal.linked_volume_id;
        native_portal = portal.native_portal;
    }
    if (native_portal) {
        (void)CreativeReflectionBridge::Instance().SafeProcessEvent(
            native_portal, "TeleportPlayerToLinkedVolume");
    }
    return OnPlayerEnterVolume(account_id, volume_id);
}

bool CreativeVolumeManager::GrantEditAccess(uint32_t volume_id,
                                            const std::string& requester_id,
                                            const std::string& target_account_id) {
    if (target_account_id.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    if (it->second.owner_account_id != requester_id) return false;
    if (it->second.read_only) return false;
    it->second.edit_access_list.insert(target_account_id);
    return true;
}

bool CreativeVolumeManager::RevokeEditAccess(uint32_t volume_id,
                                             const std::string& requester_id,
                                             const std::string& target_account_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    if (it->second.owner_account_id != requester_id) return false;
    if (target_account_id == it->second.owner_account_id) return false;
    it->second.edit_access_list.erase(target_account_id);
    if (player_active_volume_[target_account_id] == volume_id) {
        players_with_phone_.erase(target_account_id);
    }
    return true;
}

bool CreativeVolumeManager::CanPlayerEditVolume(uint32_t volume_id,
                                                const std::string& account_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    const auto& vol = it->second;
    if (vol.read_only || !vol.can_edit || vol.state != EVolumeState::Ready) return false;
    return vol.owner_account_id == account_id ||
           vol.edit_access_list.find(account_id) != vol.edit_access_list.end();
}

bool CreativeVolumeManager::OnPlayerEnterVolume(const std::string& account_id, uint32_t volume_id) {
    if (account_id.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    player_active_volume_[account_id] = volume_id;

    const auto& vol = it->second;
    const bool editable = !vol.read_only && vol.can_edit && vol.state == EVolumeState::Ready &&
                          (vol.owner_account_id == account_id ||
                           vol.edit_access_list.find(account_id) != vol.edit_access_list.end());
    if (editable) {
        players_with_phone_.insert(account_id);
        auto& bridge = CreativeReflectionBridge::Instance();
        if (ProjectR::UE5::UObject* pc = bridge.ResolveObject("FortPlayerControllerAthena")) {
            (void)bridge.SafeProcessEvent(pc, "GiveCreativePhone");
        }
    } else {
        players_with_phone_.erase(account_id);
    }
    return true;
}

bool CreativeVolumeManager::OnPlayerExitVolume(const std::string& account_id, uint32_t volume_id) {
    if (account_id.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = player_active_volume_.find(account_id);
    if (it != player_active_volume_.end() && it->second == volume_id) {
        player_active_volume_.erase(it);
    }
    players_with_phone_.erase(account_id);
    auto& bridge = CreativeReflectionBridge::Instance();
    if (ProjectR::UE5::UObject* pc = bridge.ResolveObject("FortPlayerControllerAthena")) {
        (void)bridge.SafeProcessEvent(pc, "RemoveCreativePhone");
    }
    return true;
}

bool CreativeVolumeManager::PlayerHasCreativePhone(const std::string& account_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    return players_with_phone_.find(account_id) != players_with_phone_.end();
}

bool CreativeVolumeManager::IsLocationInsideVolume(uint32_t volume_id,
                                                   const CreativeVec3& location) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    return it->second.bounds.Contains(location);
}

bool CreativeVolumeManager::AddActorToVolume(uint32_t volume_id,
                                             PlacedCreativeActorRecord record,
                                             std::string& out_error) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) {
        out_error = "volume_not_found";
        return false;
    }
    auto& vol = it->second;
    if (!vol.bounds.Contains(record.location)) {
        out_error = "out_of_volume_bounds";
        return false;
    }
    const uint64_t next_mem = static_cast<uint64_t>(vol.current_memory) + record.memory_cost;
    if (next_mem > vol.max_memory) {
        out_error = "memory_limit_exceeded";
        return false;
    }
    vol.current_memory = static_cast<uint32_t>(next_mem);
    vol.placed_actors.push_back(std::move(record));
    SyncVolumeMemoryToEngine(vol);
    out_error.clear();
    return true;
}

bool CreativeVolumeManager::UpdateActorInVolume(uint32_t volume_id,
                                                const std::string& actor_id,
                                                const CreativeVec3& new_loc,
                                                const CreativeRot3& new_rot,
                                                const CreativeVec3& new_scale,
                                                bool collision_enabled,
                                                uint32_t grid_snap,
                                                std::string& out_error) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) {
        out_error = "volume_not_found";
        return false;
    }
    auto& vol = it->second;
    if (!vol.bounds.Contains(new_loc)) {
        out_error = "out_of_volume_bounds";
        return false;
    }
    for (auto& actor : vol.placed_actors) {
        if (actor.actor_id == actor_id) {
            actor.location = new_loc;
            actor.rotation = new_rot;
            actor.scale = new_scale;
            actor.collision_enabled = collision_enabled;
            actor.grid_snap = grid_snap;
            out_error.clear();
            return true;
        }
    }
    out_error = "actor_not_found";
    return false;
}

bool CreativeVolumeManager::DeleteActorFromVolume(uint32_t volume_id, const std::string& actor_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    auto& vol = it->second;
    for (auto ait = vol.placed_actors.begin(); ait != vol.placed_actors.end(); ++ait) {
        if (ait->actor_id == actor_id) {
            vol.current_memory = (vol.current_memory >= ait->memory_cost)
                                     ? (vol.current_memory - ait->memory_cost)
                                     : 0;
            vol.placed_actors.erase(ait);
            SyncVolumeMemoryToEngine(vol);
            return true;
        }
    }
    return false;
}

uint32_t CreativeVolumeManager::GetVolumeMemoryUsage(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    return (it != volumes_.end()) ? it->second.current_memory : 0;
}

bool CreativeVolumeManager::GetVolumeSnapshot(uint32_t volume_id, CreativeVolumeState& out_state) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    out_state = it->second;
    return true;
}

std::vector<CreativePortalBinding> CreativeVolumeManager::ListPortals() const {
    std::lock_guard<std::mutex> lock(mtx_);
    return std::vector<CreativePortalBinding>(portals_.begin(), portals_.end());
}

uint32_t CreativeVolumeManager::FindVolumeForPlayer(const std::string& account_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = player_active_volume_.find(account_id);
    return (it != player_active_volume_.end()) ? it->second : 0;
}

bool CreativeVolumeManager::RestoreVolumeActors(uint32_t volume_id,
                                                const std::vector<PlacedCreativeActorRecord>& actors) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = volumes_.find(volume_id);
    if (it == volumes_.end()) return false;
    auto& vol = it->second;
    vol.placed_actors = actors;
    uint32_t total_mem = 0;
    for (const auto& a : vol.placed_actors) {
        total_mem = std::min<uint32_t>(vol.max_memory, total_mem + a.memory_cost);
    }
    vol.current_memory = total_mem;
    SyncVolumeMemoryToEngine(vol);
    return true;
}

void CreativeVolumeManager::SyncVolumeMemoryToEngine(const CreativeVolumeState& vol) {
    if (!vol.native_volume) return;
    auto& bridge = CreativeReflectionBridge::Instance();
    (void)bridge.WriteInt32(vol.native_volume, "VolumeState", static_cast<int32_t>(vol.state));
    (void)bridge.WriteBool(vol.native_volume, "bCanEdit", vol.can_edit);
    (void)bridge.WriteBool(vol.native_volume, "bIsReadOnly", vol.read_only);
    (void)bridge.WriteInt32(vol.native_volume, "CurrentMemory", static_cast<int32_t>(vol.current_memory));
    (void)bridge.WriteInt32(vol.native_volume, "MaxMemory", static_cast<int32_t>(vol.max_memory));
    (void)bridge.SafeProcessEvent(vol.native_volume, "OnRep_VolumeState");
}

} // namespace ProjectR::Creative
