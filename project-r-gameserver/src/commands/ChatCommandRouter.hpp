#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace ProjectR::Commands {

struct SessionContext {
    std::string account_id = "ProjectR_OfflineUser";
    std::string build_version = "44.10";
    bool is_public_multiplayer = false;
    bool is_admin = false;
    bool allow_sandbox_cheats = false;
    bool is_stw_mode = false;

    bool CanUseSandboxCheats() const noexcept {
        return !is_public_multiplayer || is_admin || allow_sandbox_cheats;
    }
};

struct StwSpawnWeaponRequest {
    std::string account_id;
    std::string template_id;
    uint32_t power_level = 130;
    std::string element = "energy";
    bool godroll = false;
    std::vector<std::string> perks;
};

struct StwRuntimeHooks {
    std::function<bool(const StwSpawnWeaponRequest&)> spawn_weapon;
    std::function<bool(const std::string& account_id,
                       const std::string& template_id,
                       uint32_t power_level,
                       uint32_t count)> give_traps;
    std::function<bool(const std::string& account_id,
                       const std::string& material_id,
                       uint32_t amount)> give_material;
    std::function<bool(uint32_t wave)> set_ssd_wave;
    std::function<uint32_t()> skip_wave;
    std::function<bool(const std::string& account_id)> reset_base;
    std::function<bool(const std::string& husk_type, uint32_t power_level, uint32_t count)> spawn_husk;
    std::function<bool()> spawn_msk;
    std::function<void(bool cooldowns_enabled)> set_cooldowns;
    std::function<void(bool infinite_energy)> set_infinite_energy;
    std::function<void(uint32_t power_level)> set_power_level;
    std::function<bool(const std::string& account_id, uint32_t max_slots)> max_inventory;
    std::function<bool(const std::string& account_id, const std::vector<std::string>& template_ids)> drop_modded_pack;
    std::function<uint32_t(const std::string& display_name)> spawn_survivor;
    std::function<bool(uint32_t survivor_id)> rescue_survivor;
    std::function<uint32_t(const std::string& kind, const std::string& template_id, uint32_t amount)> spawn_loot_pickup;
    std::function<bool(uint32_t pickup_id)> collect_loot;
};

struct ChatCommandResponse {
    bool ok = false;
    std::string status = "error";
    std::string reply;
    std::vector<std::string> affected_ids;
};

class ChatCommandRouter {
public:
    static ChatCommandRouter& Instance();

    void SetStwHooks(StwRuntimeHooks hooks);
    void ResetHooksToDefault();

    ChatCommandResponse Execute(const SessionContext& ctx, const std::string& raw_command_line) const;

    static std::string ResolveStwWeaponTemplateId(const std::string& raw_query);
    static std::string ResolveStwTrapTemplateId(const std::string& raw_query);
    static bool IsValidElement(const std::string& element, std::string& normalized_out);
    static bool IsValidHuskClass(const std::string& raw_husk, std::string& normalized_out);
    static std::vector<std::string> BuildStwPerks(const std::string& element, bool godroll);

private:
    ChatCommandRouter();
    StwRuntimeHooks hooks_;
};

} // namespace ProjectR::Commands
