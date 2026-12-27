#pragma once

#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace ProjectR::Commands {

struct LockerLoadoutState {
    std::string character_id = "AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold";
    std::string backpack_id;
    std::string pickaxe_id = "AthenaPickaxe:DefaultPickaxe";
    std::string glider_id = "AthenaGlider:DefaultGlider";
    std::string contrail_id;
    std::string wrap_id;
    std::string kicks_id;
    std::string sidekick_id;
    std::string active_emote_id;
    std::vector<std::string> emotes;
    std::vector<std::string> jam_tracks;
};

struct CosmeticSwapResult {
    bool ok = false;
    std::string slot;
    std::string resolved_template_id;
    bool applied_native = false;
    bool synced_backend = false;
    bool sandbox_unreleased_allowed = false;
    bool used_null_metadata_fallback = false;
    std::string message;
};

struct PresetOpResult {
    bool ok = false;
    std::string action;
    std::string name;
    LockerLoadoutState loadout{};
    bool synced_backend = false;
    std::string message;
};

class McpLoadoutApplier {
public:
    using BackendPostFn = std::function<bool(const std::string& path,
                                             const std::string& json_body,
                                             std::string* out_response)>;

    static McpLoadoutApplier& Instance();

    void SetBackendTransport(BackendPostFn fn);
    void ResetForTests();

    CosmeticSwapResult ApplySlotAndSync(const std::string& account_id,
                                        const std::string& slot,
                                        const std::string& cosmetic_query,
                                        const std::string& build_version = "44.10",
                                        const std::string& variant = "",
                                        uint32_t slot_index = 0,
                                        bool allow_sandbox_unreleased = false);

    PresetOpResult SavePreset(const std::string& account_id, const std::string& preset_name);
    PresetOpResult LoadPreset(const std::string& account_id,
                              const std::string& preset_name,
                              const std::string& build_version = "44.10");

    bool SyncStwBackpackSpawn(const std::string& account_id,
                              const std::string& template_id,
                              uint32_t quantity = 1,
                              uint32_t power_level = 130,
                              const std::string& element = "energy",
                              bool godroll = false) const;

    LockerLoadoutState GetActiveLoadout(const std::string& account_id) const;
    bool ApplyStoredLoadoutNative(const std::string& account_id,
                                  const std::string& build_version = "44.10") const;

    static std::string NormalizeCosmeticSlot(const std::string& raw_slot);
    static std::string ResolveCosmeticTemplateId(const std::string& normalized_slot,
                                                 const std::string& raw_query);
    static std::string ExtractBareTemplateId(const std::string& template_id);
    static bool IsSafeIdentifier(const std::string& value, size_t max_len = 96);
    static bool IsSandboxAllowedAsset(const std::string& template_id);
    static std::string SafeDisplayLabel(const std::string& template_id,
                                        const std::string& maybe_display_name);

private:
    McpLoadoutApplier();

    bool PostBackendJson(const std::string& path,
                         const std::string& json_body,
                         std::string* out_response) const;
    bool ApplyLoadoutToUe5(const LockerLoadoutState& loadout,
                           const std::string& build_version,
                           const std::string& trigger_emote) const;

    mutable std::mutex mtx_;
    std::unordered_map<std::string, LockerLoadoutState> active_loadouts_;
    std::unordered_map<std::string, std::unordered_map<std::string, LockerLoadoutState>> presets_;
    BackendPostFn backend_post_;
};

} // namespace ProjectR::Commands
