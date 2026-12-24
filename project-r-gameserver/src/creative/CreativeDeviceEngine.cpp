#include "CreativeDeviceEngine.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <sstream>

namespace ProjectR::Creative {

namespace {

std::string LowerStr(std::string s) {
    for (char& ch : s) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    return s;
}

bool ParseBoolVal(const std::string& s, bool fallback = false) {
    const std::string l = LowerStr(s);
    if (l == "true" || l == "1" || l == "yes" || l == "on") return true;
    if (l == "false" || l == "0" || l == "no" || l == "off") return false;
    return fallback;
}

double ParseDoubleVal(const std::string& s, double fallback) {
    if (s.empty()) return fallback;
    char* end = nullptr;
    const double v = std::strtod(s.c_str(), &end);
    return (end != s.c_str()) ? v : fallback;
}

int32_t ParseIntVal(const std::string& s, int32_t fallback) {
    if (s.empty()) return fallback;
    char* end = nullptr;
    const long v = std::strtol(s.c_str(), &end, 10);
    return (end != s.c_str()) ? static_cast<int32_t>(v) : fallback;
}

bool PointInsideExtents(const CreativeVec3& p, const CreativeVec3& center, const CreativeVec3& ext) {
    return std::fabs(p.x - center.x) <= ext.x &&
           std::fabs(p.y - center.y) <= ext.y &&
           std::fabs(p.z - center.z) <= ext.z;
}

double Dist3D(const CreativeVec3& a, const CreativeVec3& b) {
    const double dx = a.x - b.x;
    const double dy = a.y - b.y;
    const double dz = a.z - b.z;
    return std::sqrt(dx * dx + dy * dy + dz * dz);
}

std::vector<std::string> SplitCsv(const std::string& csv) {
    std::vector<std::string> out;
    std::stringstream ss(csv);
    std::string tok;
    while (std::getline(ss, tok, ',')) {
        size_t s = 0;
        while (s < tok.size() && std::isspace(static_cast<unsigned char>(tok[s]))) ++s;
        size_t e = tok.size();
        while (e > s && std::isspace(static_cast<unsigned char>(tok[e - 1]))) --e;
        if (e > s) out.push_back(tok.substr(s, e - s));
    }
    return out;
}

} // namespace

CreativeDeviceEngine& CreativeDeviceEngine::Instance() {
    static CreativeDeviceEngine inst;
    return inst;
}

void CreativeDeviceEngine::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    devices_.clear();
    players_.clear();
    channel_bus_.clear();
    direct_graph_.clear();
    saved_device_snapshots_.clear();
    saved_channels_.clear();
    saved_direct_graph_.clear();
    dispatch_log_.clear();
}

void CreativeDeviceEngine::SnapshotAndClearPreGameState(uint32_t volume_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    std::vector<DeviceInstanceState> snap;
    for (auto& [id, dev] : devices_) {
        if (dev.volume_id != volume_id) continue;
        snap.push_back(dev);
        // Auto-start devices configured for GameStart (Timer / Sequencer / Sentry)
        if (dev.type == CreativeDeviceType::TimerDevice &&
            ParseBoolVal(dev.options.count("AutoStart") ? dev.options["AutoStart"] : "false", false)) {
            dev.timer_running = true;
            dev.timer_paused = false;
            dev.timer_elapsed_sec = 0.0;
        }
        if (dev.type == CreativeDeviceType::SentrySpawner && dev.enabled) {
            dev.sentry.spawned = true;
            dev.sentry.blackboard.alive = true;
            dev.sentry.blackboard.health = dev.sentry.blackboard.max_health;
        }
    }
    saved_device_snapshots_[volume_id] = std::move(snap);
    saved_channels_[volume_id] = channel_bus_[volume_id];
    saved_direct_graph_[volume_id] = direct_graph_[volume_id];
}

void CreativeDeviceEngine::RestoreVolumeDevicesSnapshot(uint32_t volume_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = saved_device_snapshots_.find(volume_id);
    if (it != saved_device_snapshots_.end()) {
        for (const auto& saved : it->second) {
            devices_[saved.actor_id] = saved;
        }
    }
    if (auto cit = saved_channels_.find(volume_id); cit != saved_channels_.end()) {
        channel_bus_[volume_id] = cit->second;
    }
    if (auto dit = saved_direct_graph_.find(volume_id); dit != saved_direct_graph_.end()) {
        direct_graph_[volume_id] = dit->second;
    }
    for (auto& [pid, p] : players_) {
        p.carrying_flag_actor_id.clear();
        p.modifier_remaining_sec = 0.0;
        p.gravity_scale = 1.0;
        p.speed_multiplier = 1.0;
    }
}

bool CreativeDeviceEngine::RegisterDevice(const DeviceInstanceState& initial_state) {
    if (initial_state.actor_id.empty()) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    DeviceInstanceState copy = initial_state;
    for (const auto& [k, v] : initial_state.options) {
        ApplySingleOptionUnlocked(copy, k, v);
    }
    devices_[copy.actor_id] = std::move(copy);
    return true;
}

bool CreativeDeviceEngine::ApplyPropertyOverrides(const std::string& actor_id,
                                                  const std::unordered_map<std::string, std::string>& overrides) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = devices_.find(actor_id);
    if (it == devices_.end()) return false;
    auto& bridge = CreativeReflectionBridge::Instance();

    for (const auto& [k, v] : overrides) {
        it->second.options[k] = v;
        ApplySingleOptionUnlocked(it->second, k, v);
        if (it->second.native_actor) {
            (void)bridge.ImportPropertyText(it->second.native_actor, k, v);
        }
    }
    if (it->second.native_actor) {
        (void)bridge.SafeProcessEvent(it->second.native_actor, "ServerSetPropertyOverrides");
        (void)bridge.SafeProcessEvent(it->second.native_actor, "ServerSetCreativeOption");
    }
    dispatch_log_.push_back({actor_id, "ApplyPropertyOverrides", std::to_string(overrides.size()) + " keys"});
    return true;
}

bool CreativeDeviceEngine::SetCreativeOption(const std::string& actor_id,
                                             const std::string& key,
                                             const std::string& value) {
    return ApplyPropertyOverrides(actor_id, {{key, value}});
}

void CreativeDeviceEngine::ApplySingleOptionUnlocked(DeviceInstanceState& dev,
                                                     const std::string& key,
                                                     const std::string& value) {
    const std::string lk = LowerStr(key);
    if (lk == "enabled" || lk == "benabled") {
        dev.enabled = ParseBoolVal(value, true);
    } else if (lk == "visibleduringgame" || lk == "bvisibleduringgame") {
        dev.visible_during_game = ParseBoolVal(value, true);
    } else if (lk == "duration" || lk == "timer_duration") {
        dev.timer_duration_sec = std::max(1.0, ParseDoubleVal(value, 30.0));
    } else if (lk == "damage" || lk == "damageamount") {
        dev.damage_amount = std::max(0.0, ParseDoubleVal(value, 10.0));
    } else if (lk == "health" || lk == "maxhealth") {
        dev.device_health = std::max(1.0, ParseDoubleVal(value, 200.0));
        dev.sentry.blackboard.max_health = static_cast<float>(dev.device_health);
        dev.sentry.blackboard.health = dev.sentry.blackboard.max_health;
    } else if (lk == "shield") {
        dev.sentry.blackboard.shield = static_cast<float>(std::max(0.0, ParseDoubleVal(value, 100.0)));
    } else if (lk == "weapon" || lk == "equippedweapon" || lk == "items") {
        const auto items = SplitCsv(value);
        if (!items.empty()) {
            dev.queued_items = items;
            dev.sentry.blackboard.equipped_weapon_id = items[0];
        }
    } else if (lk == "cost" || lk == "resourcecost") {
        dev.resource_cost = std::max(0, ParseIntVal(value, 100));
    } else if (lk == "resourcetype") {
        dev.resource_type = value;
    } else if (lk == "linkgroup" && !value.empty()) {
        dev.link_group = static_cast<char>(std::toupper(static_cast<unsigned char>(value[0])));
    } else if (lk == "targetgroup" && !value.empty()) {
        dev.target_group = static_cast<char>(std::toupper(static_cast<unsigned char>(value[0])));
    } else if (lk == "vehicletype") {
        dev.vehicle_type = value;
    } else if (lk == "text" || lk == "message" || lk == "billboardtext") {
        dev.display_text = value;
    } else if (lk == "boxwidth" || lk == "width") {
        dev.extents.x = std::max(25.0, ParseDoubleVal(value, 250.0));
    } else if (lk == "boxdepth" || lk == "depth") {
        dev.extents.y = std::max(25.0, ParseDoubleVal(value, 250.0));
    } else if (lk == "boxheight" || lk == "height") {
        dev.extents.z = std::max(25.0, ParseDoubleVal(value, 250.0));
    } else if (lk.rfind("channel_recv_", 0) == 0) {
        const uint16_t ch = static_cast<uint16_t>(std::clamp(ParseIntVal(value, 0), 0, static_cast<int32_t>(kMaxChannels)));
        if (ch >= 1) {
            const std::string fn = key.substr(13);
            channel_bus_[dev.volume_id][ch].push_back({ch, dev.actor_id, fn});
        }
    }
}

void CreativeDeviceEngine::BindChannelReceiver(uint32_t volume_id,
                                               uint16_t channel,
                                               const std::string& target_actor_id,
                                               const std::string& target_function) {
    if (channel < 1 || channel > kMaxChannels || target_actor_id.empty()) return;
    std::lock_guard<std::mutex> lock(mtx_);
    channel_bus_[volume_id][channel].push_back({channel, target_actor_id, target_function});
}

void CreativeDeviceEngine::BindDirectEvent(uint32_t volume_id, const DirectEventEdge& edge) {
    if (edge.source_actor_id.empty() || edge.source_event.empty() ||
        edge.target_actor_id.empty() || edge.target_function.empty()) {
        return;
    }
    std::lock_guard<std::mutex> lock(mtx_);
    direct_graph_[volume_id].push_back(edge);
}

void CreativeDeviceEngine::EmitDeviceEvent(const std::string& source_actor_id,
                                           const std::string& source_event,
                                           const std::string& instigator_account_id,
                                           uint32_t recursion_depth) {
    std::lock_guard<std::mutex> lock(mtx_);
    EmitDeviceEventUnlocked(source_actor_id, source_event, instigator_account_id, recursion_depth);
}

void CreativeDeviceEngine::TransmitOnChannel(uint32_t volume_id,
                                             uint16_t channel,
                                             const std::string& instigator_account_id,
                                             uint32_t recursion_depth) {
    std::lock_guard<std::mutex> lock(mtx_);
    TransmitOnChannelUnlocked(volume_id, channel, instigator_account_id, recursion_depth);
}

bool CreativeDeviceEngine::InvokeDeviceFunction(const std::string& actor_id,
                                                const std::string& function_name,
                                                const std::string& instigator_account_id,
                                                uint32_t recursion_depth) {
    std::lock_guard<std::mutex> lock(mtx_);
    if (devices_.find(actor_id) == devices_.end()) return false;
    InvokeFunctionUnlocked(actor_id, function_name, instigator_account_id, recursion_depth);
    return true;
}

void CreativeDeviceEngine::TransmitOnChannelUnlocked(uint32_t volume_id,
                                                     uint16_t channel,
                                                     const std::string& instigator_account_id,
                                                     uint32_t recursion_depth) {
    if (channel < 1 || channel > kMaxChannels || recursion_depth >= kMaxRoutingDepth) return;
    auto vit = channel_bus_.find(volume_id);
    if (vit == channel_bus_.end()) return;
    auto cit = vit->second.find(channel);
    if (cit == vit->second.end()) return;

    const auto receivers = cit->second;
    for (const auto& r : receivers) {
        InvokeFunctionUnlocked(r.target_actor_id, r.target_function, instigator_account_id, recursion_depth + 1);
    }
}

void CreativeDeviceEngine::EmitDeviceEventUnlocked(const std::string& source_actor_id,
                                                   const std::string& source_event,
                                                   const std::string& instigator_account_id,
                                                   uint32_t recursion_depth) {
    if (recursion_depth >= kMaxRoutingDepth) return;
    auto dit = devices_.find(source_actor_id);
    if (dit == devices_.end()) return;
    DeviceInstanceState& src = dit->second;
    src.transmitted_events.push_back(source_event);

    const uint32_t vol_id = src.volume_id;

    // 1. Direct Event Binding (Ch3 S4+ / v22.00-v44.10+)
    if (auto git = direct_graph_.find(vol_id); git != direct_graph_.end()) {
        const auto edges = git->second;
        for (const auto& edge : edges) {
            if (edge.source_actor_id == source_actor_id && edge.source_event == source_event) {
                InvokeFunctionUnlocked(edge.target_actor_id, edge.target_function,
                                       instigator_account_id, recursion_depth + 1);
            }
        }
    }

    // 2. Channels 1-300 (Ch1 S7-Ch3 S3 / v7.00-v21.50, also coexists when configured via options)
    const std::string opt_key = "Transmit_" + source_event;
    if (auto oit = src.options.find(opt_key); oit != src.options.end()) {
        const uint16_t ch = static_cast<uint16_t>(std::clamp(ParseIntVal(oit->second, 0), 0, static_cast<int32_t>(kMaxChannels)));
        if (ch >= 1) {
            TransmitOnChannelUnlocked(vol_id, ch, instigator_account_id, recursion_depth + 1);
        }
    }
}

void CreativeDeviceEngine::GrantItemToPlayerUnlocked(PlayerCreativeRuntimeState& p,
                                                       const std::string& item_id) {
    if (item_id.empty()) return;
    p.inventory_items.push_back(item_id);
}

void CreativeDeviceEngine::InvokeFunctionUnlocked(const std::string& actor_id,
                                                  const std::string& function_name,
                                                  const std::string& instigator_account_id,
                                                  uint32_t recursion_depth) {
    if (recursion_depth >= kMaxRoutingDepth) return;
    auto it = devices_.find(actor_id);
    if (it == devices_.end()) return;
    DeviceInstanceState& dev = it->second;
    const std::string fn = LowerStr(function_name);

    dispatch_log_.push_back({actor_id, function_name, instigator_account_id});

    if (dev.native_actor) {
        (void)CreativeReflectionBridge::Instance().SafeProcessEvent(dev.native_actor, function_name);
    }

    if (fn == "enable" || fn == "turnon") {
        dev.enabled = true;
        if (dev.type == CreativeDeviceType::ConditionalButton) {
            dev.switch_state = true;
        }
        return;
    }
    if (fn == "disable" || fn == "turnoff") {
        dev.enabled = false;
        if (dev.type == CreativeDeviceType::ConditionalButton) {
            dev.switch_state = false;
        }
        return;
    }
    if (fn == "reset") {
        dev.trigger_count = 0;
        dev.cooldown_remaining = 0.0;
        dev.timer_running = false;
        dev.timer_paused = false;
        dev.timer_elapsed_sec = 0.0;
        dev.exploded = false;
        dev.capture_progress = 0.0;
        dev.flag_at_base = true;
        dev.flag_carrier_id.clear();
        return;
    }

    switch (dev.type) {
    case CreativeDeviceType::ItemSpawner:
    case CreativeDeviceType::ItemGranter: {
        if (!dev.enabled || dev.queued_items.empty()) break;
        if (fn == "grantitem" || fn == "spawn" || fn == "cycle" || fn == "trigger" || fn == "activate") {
            if (auto pit = players_.find(instigator_account_id); pit != players_.end()) {
                if (ParseBoolVal(dev.options.count("ClearInventory") ? dev.options["ClearInventory"] : "false")) {
                    pit->second.inventory_items.clear();
                }
                const bool grant_all = ParseBoolVal(dev.options.count("GrantAll") ? dev.options["GrantAll"] : "false");
                if (grant_all) {
                    for (const auto& item : dev.queued_items) {
                        GrantItemToPlayerUnlocked(pit->second, item);
                    }
                } else {
                    const std::string& item = dev.queued_items[dev.item_cursor % dev.queued_items.size()];
                    GrantItemToPlayerUnlocked(pit->second, item);
                    dev.item_cursor = (dev.item_cursor + 1) % dev.queued_items.size();
                }
            }
            EmitDeviceEventUnlocked(actor_id, "OnItemGranted", instigator_account_id, recursion_depth + 1);
        }
        break;
    }
    case CreativeDeviceType::TriggerDevice: {
        if (!dev.enabled) break;
        const uint32_t max_trig = static_cast<uint32_t>(std::max(0, ParseIntVal(
            dev.options.count("MaxTriggers") ? dev.options["MaxTriggers"] : "0", 0)));
        if (max_trig > 0 && dev.trigger_count >= max_trig) break;
        if (dev.cooldown_remaining > 0.0) break;
        ++dev.trigger_count;
        dev.cooldown_remaining = std::max(0.0, ParseDoubleVal(
            dev.options.count("ResetDelay") ? dev.options["ResetDelay"] : "0.0", 0.0));
        EmitDeviceEventUnlocked(actor_id, "OnTriggered", instigator_account_id, recursion_depth + 1);
        break;
    }
    case CreativeDeviceType::TimerDevice: {
        if (fn == "start") {
            dev.timer_running = true;
            dev.timer_paused = false;
        } else if (fn == "pause") {
            dev.timer_paused = true;
        } else if (fn == "complete") {
            dev.timer_running = false;
            dev.timer_elapsed_sec = dev.timer_duration_sec;
            EmitDeviceEventUnlocked(actor_id, "OnSuccess", instigator_account_id, recursion_depth + 1);
        }
        break;
    }
    case CreativeDeviceType::ScoreManager: {
        auto pit = players_.find(instigator_account_id);
        if (pit != players_.end()) {
            const int32_t delta = ParseIntVal(
                dev.options.count("ScoreValue") ? dev.options["ScoreValue"] : "1", 1);
            if (fn == "increment" || fn == "activate" || fn == "trigger") {
                pit->second.score += delta;
            } else if (fn == "decrement") {
                pit->second.score -= delta;
            } else if (fn == "setscore") {
                pit->second.score = delta;
            }
            const int32_t target_score = ParseIntVal(
                dev.options.count("TargetScore") ? dev.options["TargetScore"] : "0", 0);
            if (target_score > 0 && pit->second.score >= target_score) {
                EmitDeviceEventUnlocked(actor_id, "OnScoreOutput", instigator_account_id, recursion_depth + 1);
            }
        }
        break;
    }
    case CreativeDeviceType::HudMessageDevice: {
        if (fn == "show" || fn == "activate" || fn == "trigger") {
            const std::string msg = dev.display_text.empty() ? "Objective Updated" : dev.display_text;
            if (!instigator_account_id.empty()) {
                if (auto pit = players_.find(instigator_account_id); pit != players_.end()) {
                    pit->second.active_hud_message = msg;
                }
            } else {
                for (auto& [pid, p] : players_) p.active_hud_message = msg;
            }
        } else if (fn == "hide") {
            for (auto& [pid, p] : players_) p.active_hud_message.clear();
        }
        break;
    }
    case CreativeDeviceType::PopupDialogDevice: {
        if (fn == "show" || fn == "activate") {
            const std::string title = dev.options.count("Title") ? dev.options["Title"] : "Notice";
            const std::string body = dev.display_text.empty() ? "Choose an option" : dev.display_text;
            const auto buttons = dev.options.count("Buttons")
                                     ? SplitCsv(dev.options["Buttons"])
                                     : std::vector<std::string>{"Confirm", "Cancel"};
            for (auto& [pid, p] : players_) {
                if (!instigator_account_id.empty() && pid != instigator_account_id) continue;
                p.active_popup_title = title;
                p.active_popup_body = body;
                p.active_popup_buttons = buttons;
            }
        }
        break;
    }
    case CreativeDeviceType::ExplosiveDevice: {
        if (!dev.exploded && (fn == "explode" || fn == "activate" || fn == "trigger")) {
            dev.exploded = true;
            const double radius = std::max(250.0, ParseDoubleVal(
                dev.options.count("BlastRadius") ? dev.options["BlastRadius"] : "1200", 1200.0));
            const double blast_dmg = std::max(0.0, ParseDoubleVal(
                dev.options.count("PlayerDamage") ? dev.options["PlayerDamage"] : "150", 150.0));
            for (auto& [pid, p] : players_) {
                if (Dist3D(p.location, dev.location) <= radius) {
                    const double shield_abs = std::min(p.shield, blast_dmg);
                    p.shield -= shield_abs;
                    p.health = std::max(0.0, p.health - (blast_dmg - shield_abs));
                }
            }
            EmitDeviceEventUnlocked(actor_id, "OnExploded", instigator_account_id, recursion_depth + 1);
        }
        break;
    }
    case CreativeDeviceType::Teleporter: {
        if (!dev.enabled || (fn != "teleport" && fn != "activate")) break;
        if (auto pit = players_.find(instigator_account_id); pit != players_.end()) {
            for (const auto& [did, other] : devices_) {
                if (other.type == CreativeDeviceType::Teleporter && other.volume_id == dev.volume_id &&
                    other.link_group == dev.target_group && other.actor_id != dev.actor_id) {
                    pit->second.location = other.location;
                    EmitDeviceEventUnlocked(actor_id, "OnTeleported", instigator_account_id, recursion_depth + 1);
                    break;
                }
            }
        }
        break;
    }
    case CreativeDeviceType::VehicleSpawner: {
        if (fn == "spawn" || fn == "respawnvehicle" || fn == "activate") {
            dev.spawned_vehicle_id = dev.vehicle_type + "_" + dev.actor_id;
            EmitDeviceEventUnlocked(actor_id, "OnVehicleSpawned", instigator_account_id, recursion_depth + 1);
        }
        break;
    }
    case CreativeDeviceType::SequencerDevice: {
        if (fn == "start" || fn == "activate" || fn == "trigger") {
            dev.sequencer_active = true;
            dev.sequencer_progress = 0.0;
        } else if (fn == "stop") {
            dev.sequencer_active = false;
        }
        break;
    }
    case CreativeDeviceType::RngDevice: {
        if (fn == "activate" || fn == "trigger" || fn == "roll") {
            const int32_t min_v = ParseIntVal(dev.options.count("MinValue") ? dev.options["MinValue"] : "1", 1);
            const int32_t max_v = std::max(min_v, ParseIntVal(dev.options.count("MaxValue") ? dev.options["MaxValue"] : "10", 10));
            const int32_t win_v = ParseIntVal(dev.options.count("WinningValue") ? dev.options["WinningValue"] : "5", 5);
            const int32_t span = max_v - min_v + 1;
            const int32_t roll = min_v + static_cast<int32_t>((dev.trigger_count * 37u + 13u) % static_cast<uint32_t>(span));
            ++dev.trigger_count;
            dev.rng_last_roll = roll;
            EmitDeviceEventUnlocked(actor_id, (roll >= win_v) ? "OnWin" : "OnLose",
                                    instigator_account_id, recursion_depth + 1);
        }
        break;
    }
    case CreativeDeviceType::SentrySpawner: {
        if (fn == "spawn" || fn == "activate") {
            dev.sentry.spawned = true;
            dev.sentry.blackboard.alive = true;
            dev.sentry.blackboard.health = dev.sentry.blackboard.max_health;
        }
        break;
    }
    case CreativeDeviceType::ClassDesignerSelector: {
        if (auto pit = players_.find(instigator_account_id); pit != players_.end()) {
            const uint8_t cls = static_cast<uint8_t>(std::clamp(
                ParseIntVal(dev.options.count("ClassSlot") ? dev.options["ClassSlot"] : "1", 1), 1, 16));
            pit->second.class_slot = cls;
            pit->second.max_health = ParseDoubleVal(
                dev.options.count("MaxHealth") ? dev.options["MaxHealth"] : "100", 100.0);
            pit->second.health = pit->second.max_health;
            pit->second.max_shield = ParseDoubleVal(
                dev.options.count("MaxShield") ? dev.options["MaxShield"] : "100", 100.0);
            pit->second.shield = pit->second.max_shield;
            pit->second.speed_multiplier = ParseDoubleVal(
                dev.options.count("SpeedMultiplier") ? dev.options["SpeedMultiplier"] : "1.0", 1.0);
            for (const auto& item : dev.queued_items) {
                GrantItemToPlayerUnlocked(pit->second, item);
            }
            EmitDeviceEventUnlocked(actor_id, "OnClassSwitched", instigator_account_id, recursion_depth + 1);
        }
        break;
    }
    case CreativeDeviceType::SkydiveMovement: {
        if (auto pit = players_.find(instigator_account_id); pit != players_.end()) {
            pit->second.speed_multiplier = ParseDoubleVal(
                dev.options.count("SpeedMultiplier") ? dev.options["SpeedMultiplier"] : "1.5", 1.5);
            pit->second.gravity_scale = ParseDoubleVal(
                dev.options.count("GravityMultiplier") ? dev.options["GravityMultiplier"] : "0.5", 0.5);
            pit->second.modifier_remaining_sec = ParseDoubleVal(
                dev.options.count("Duration") ? dev.options["Duration"] : "5.0", 5.0);
        }
        break;
    }
    default:
        break;
    }
}

void CreativeDeviceEngine::UpsertPlayer(const PlayerCreativeRuntimeState& player) {
    if (player.account_id.empty()) return;
    std::lock_guard<std::mutex> lock(mtx_);
    players_[player.account_id] = player;
}

bool CreativeDeviceEngine::GetPlayerState(const std::string& account_id,
                                          PlayerCreativeRuntimeState& out_state) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = players_.find(account_id);
    if (it == players_.end()) return false;
    out_state = it->second;
    return true;
}

bool CreativeDeviceEngine::GetDeviceState(const std::string& actor_id,
                                          DeviceInstanceState& out_state) const {
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = devices_.find(actor_id);
    if (it == devices_.end()) return false;
    out_state = it->second;
    return true;
}

std::vector<DeviceInstanceState> CreativeDeviceEngine::ListVolumeDevices(uint32_t volume_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    std::vector<DeviceInstanceState> out;
    for (const auto& [id, dev] : devices_) {
        if (dev.volume_id == volume_id) out.push_back(dev);
    }
    return out;
}

std::vector<DeviceDispatchLogEntry> CreativeDeviceEngine::DrainDispatchLog() {
    std::lock_guard<std::mutex> lock(mtx_);
    auto copy = std::move(dispatch_log_);
    dispatch_log_.clear();
    return copy;
}

CreativeVec3 CreativeDeviceEngine::SelectSpawnLocationForPlayer(uint32_t volume_id,
                                                                 const std::string& account_id) const {
    std::lock_guard<std::mutex> lock(mtx_);
    if (auto pit = players_.find(account_id); pit != players_.end() && pit->second.has_checkpoint) {
        return pit->second.checkpoint_location;
    }

    uint32_t team = 1;
    uint8_t cls = 0;
    if (auto pit = players_.find(account_id); pit != players_.end()) {
        team = pit->second.team_index;
        cls = pit->second.class_slot;
    }

    const DeviceInstanceState* best_pad = nullptr;
    int32_t best_priority = -999999;

    for (const auto& [id, dev] : devices_) {
        if (dev.volume_id != volume_id || dev.type != CreativeDeviceType::PlayerSpawnPad || !dev.enabled) {
            continue;
        }
        const int32_t pad_team = ParseIntVal(dev.options.count("Team") ? dev.options.at("Team") : "0", 0);
        const int32_t pad_class = ParseIntVal(dev.options.count("ClassSlot") ? dev.options.at("ClassSlot") : "0", 0);
        if (pad_team > 0 && static_cast<uint32_t>(pad_team) != team) continue;
        if (pad_class > 0 && static_cast<uint8_t>(pad_class) != cls) continue;

        const int32_t priority = ParseIntVal(dev.options.count("Priority") ? dev.options.at("Priority") : "1", 1);
        if (!best_pad || priority < best_priority) {
            best_pad = &dev;
            best_priority = priority;
        }
    }

    return best_pad ? best_pad->location : CreativeVec3{20000.0, 0.0, 500.0};
}

void CreativeDeviceEngine::NotifyPlayerOverlap(uint32_t volume_id,
                                               const std::string& account_id,
                                               const CreativeVec3& pos) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto pit = players_.find(account_id);
    if (pit == players_.end()) return;
    pit->second.location = pos;

    // Gather matching device IDs first so map iteration stays safe during callbacks.
    std::vector<std::string> hit_ids;
    for (const auto& [id, dev] : devices_) {
        if (dev.volume_id == volume_id && dev.enabled && PointInsideExtents(pos, dev.location, dev.extents)) {
            hit_ids.push_back(id);
        }
    }

    for (const auto& id : hit_ids) {
        auto dit = devices_.find(id);
        if (dit == devices_.end()) continue;
        DeviceInstanceState& dev = dit->second;
        switch (dev.type) {
        case CreativeDeviceType::PlayerCheckpoint: {
            pit->second.has_checkpoint = true;
            pit->second.checkpoint_location = dev.location;
            if (ParseBoolVal(dev.options.count("SaveInventory") ? dev.options["SaveInventory"] : "false")) {
                pit->second.saved_checkpoint_items = pit->second.inventory_items;
            }
            EmitDeviceEventUnlocked(id, "OnFirstActivation", account_id, 0);
            break;
        }
        case CreativeDeviceType::TriggerDevice: {
            InvokeFunctionUnlocked(id, "Trigger", account_id, 0);
            break;
        }
        case CreativeDeviceType::MutatorZone: {
            pit->second.gravity_scale = ParseDoubleVal(
                dev.options.count("Gravity") ? dev.options["Gravity"] : "1.0", 1.0);
            pit->second.speed_multiplier = ParseDoubleVal(
                dev.options.count("MovementSpeed") ? dev.options["MovementSpeed"] : "1.0", 1.0);
            pit->second.allow_building = ParseBoolVal(
                dev.options.count("AllowBuilding") ? dev.options["AllowBuilding"] : "true", true);
            pit->second.allow_weapon_fire = ParseBoolVal(
                dev.options.count("AllowWeaponFire") ? dev.options["AllowWeaponFire"] : "true", true);
            pit->second.siphon_per_elim = static_cast<uint32_t>(std::max(0, ParseIntVal(
                dev.options.count("HealthOnElim") ? dev.options["HealthOnElim"] : "0", 0)));
            EmitDeviceEventUnlocked(id, "OnPlayerEnteringZone", account_id, 0);
            break;
        }
        case CreativeDeviceType::Teleporter: {
            InvokeFunctionUnlocked(id, "Teleport", account_id, 0);
            break;
        }
        case CreativeDeviceType::CaptureAreaFlag: {
            const std::string mode = LowerStr(dev.options.count("Mode") ? dev.options["Mode"] : "capture_area");
            if (mode == "flag") {
                if (dev.flag_at_base && pit->second.carrying_flag_actor_id.empty()) {
                    dev.flag_at_base = false;
                    dev.flag_carrier_id = account_id;
                    pit->second.carrying_flag_actor_id = id;
                    EmitDeviceEventUnlocked(id, "OnFlagPickedUp", account_id, 0);
                } else if (!pit->second.carrying_flag_actor_id.empty() &&
                           pit->second.carrying_flag_actor_id != id) {
                    const std::string carried = pit->second.carrying_flag_actor_id;
                    pit->second.carrying_flag_actor_id.clear();
                    if (auto fit = devices_.find(carried); fit != devices_.end()) {
                        fit->second.flag_at_base = true;
                        fit->second.flag_carrier_id.clear();
                    }
                    pit->second.score += 1;
                    EmitDeviceEventUnlocked(id, "OnFlagCaptured", account_id, 0);
                }
            } else {
                dev.capturing_team = pit->second.team_index;
            }
            break;
        }
        case CreativeDeviceType::SkydiveMovement: {
            const std::string kind = LowerStr(dev.options.count("Kind") ? dev.options["Kind"] : "modulator");
            if (kind == "skydive") {
                const double launch_z = ParseDoubleVal(
                    dev.options.count("LaunchForce") ? dev.options["LaunchForce"] : "1800", 1800.0);
                pit->second.velocity.z = launch_z;
            } else {
                InvokeFunctionUnlocked(id, "Activate", account_id, 0);
            }
            break;
        }
        case CreativeDeviceType::ItemSpawner: {
            InvokeFunctionUnlocked(id, "GrantItem", account_id, 0);
            break;
        }
        default:
            break;
        }
    }
}

void CreativeDeviceEngine::NotifyPlayerExitOverlap(uint32_t volume_id, const std::string& account_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto pit = players_.find(account_id);
    if (pit == players_.end()) return;
    pit->second.gravity_scale = 1.0;
    pit->second.speed_multiplier = 1.0;
    pit->second.allow_building = true;
    pit->second.allow_weapon_fire = true;

    for (const auto& [id, dev] : devices_) {
        if (dev.volume_id == volume_id && dev.type == CreativeDeviceType::MutatorZone && dev.enabled) {
            EmitDeviceEventUnlocked(id, "OnPlayerExitingZone", account_id, 0);
        }
    }
}

bool CreativeDeviceEngine::InteractWithDevice(const std::string& actor_id,
                                              const std::string& account_id,
                                              uint32_t button_index) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto dit = devices_.find(actor_id);
    auto pit = players_.find(account_id);
    if (dit == devices_.end() || pit == players_.end()) return false;
    DeviceInstanceState& dev = dit->second;
    PlayerCreativeRuntimeState& p = pit->second;

    switch (dev.type) {
    case CreativeDeviceType::VendingMachine: {
        if (!dev.enabled || dev.queued_items.empty()) return false;
        const std::string r = LowerStr(dev.resource_type);
        int32_t* pool = &p.wood;
        if (r == "stone") pool = &p.stone;
        else if (r == "metal") pool = &p.metal;
        else if (r == "gold") pool = &p.gold;
        if (*pool < dev.resource_cost) return false;
        *pool -= dev.resource_cost;
        const std::string& granted = dev.queued_items[dev.item_cursor % dev.queued_items.size()];
        GrantItemToPlayerUnlocked(p, granted);
        dev.item_cursor = (dev.item_cursor + 1) % dev.queued_items.size();
        EmitDeviceEventUnlocked(actor_id, "OnItemSpawned", account_id, 0);
        return true;
    }
    case CreativeDeviceType::ConditionalButton: {
        if (!dev.enabled || dev.cooldown_remaining > 0.0) return false;
        const std::string key_item = dev.options.count("KeyItem") ? dev.options["KeyItem"] : "";
        if (!key_item.empty()) {
            auto kit = std::find(p.inventory_items.begin(), p.inventory_items.end(), key_item);
            if (kit == p.inventory_items.end()) return false;
            if (ParseBoolVal(dev.options.count("ConsumeKeyItem") ? dev.options["ConsumeKeyItem"] : "true", true)) {
                p.inventory_items.erase(kit);
            }
        }
        dev.switch_state = !dev.switch_state;
        dev.cooldown_remaining = std::max(0.0, ParseDoubleVal(
            dev.options.count("Cooldown") ? dev.options["Cooldown"] : "0.0", 0.0));
        EmitDeviceEventUnlocked(actor_id, "OnInteracted", account_id, 0);
        EmitDeviceEventUnlocked(actor_id, dev.switch_state ? "OnTurnedOn" : "OnTurnedOff", account_id, 0);
        return true;
    }
    case CreativeDeviceType::PopupDialogDevice: {
        p.active_popup_title.clear();
        p.active_popup_body.clear();
        std::ostringstream ev;
        ev << "OnButton_" << (button_index + 1);
        EmitDeviceEventUnlocked(actor_id, ev.str(), account_id, 0);
        return true;
    }
    default:
        EmitDeviceEventUnlocked(actor_id, "OnInteracted", account_id, 0);
        return true;
    }
}

bool CreativeDeviceEngine::ApplyWeaponDamageToDevice(const std::string& actor_id,
                                                     double damage,
                                                     const std::string& instigator_account_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto dit = devices_.find(actor_id);
    if (dit == devices_.end() || !dit->second.enabled) return false;
    DeviceInstanceState& dev = dit->second;

    if (dev.type == CreativeDeviceType::TriggerDevice) {
        if (ParseBoolVal(dev.options.count("TriggerByDamage") ? dev.options["TriggerByDamage"] : "false")) {
            InvokeFunctionUnlocked(actor_id, "Trigger", instigator_account_id, 0);
            return true;
        }
        return false;
    }

    if (dev.type == CreativeDeviceType::ExplosiveDevice && !dev.exploded) {
        dev.device_health -= std::max(0.0, damage);
        if (dev.device_health <= 0.0) {
            InvokeFunctionUnlocked(actor_id, "Explode", instigator_account_id, 0);
        }
        return true;
    }

    if (dev.type == CreativeDeviceType::SentrySpawner && dev.sentry.spawned && dev.sentry.blackboard.alive) {
        float rem = static_cast<float>(std::max(0.0, damage));
        const float shield_abs = std::min(dev.sentry.blackboard.shield, rem);
        dev.sentry.blackboard.shield -= shield_abs;
        rem -= shield_abs;
        dev.sentry.blackboard.health = std::max(0.0f, dev.sentry.blackboard.health - rem);
        if (dev.sentry.blackboard.health <= 0.0f) {
            dev.sentry.blackboard.alive = false;
            EmitDeviceEventUnlocked(actor_id, "OnEliminated", instigator_account_id, 0);
        }
        return true;
    }

    return false;
}

void CreativeDeviceEngine::ApplyEliminationRewards(uint32_t volume_id, const std::string& killer_account_id) {
    std::lock_guard<std::mutex> lock(mtx_);
    auto pit = players_.find(killer_account_id);
    if (pit == players_.end()) return;
    PlayerCreativeRuntimeState& killer = pit->second;
    if (killer.siphon_per_elim > 0) {
        const double siphon = static_cast<double>(killer.siphon_per_elim);
        const double hp_room = std::max(0.0, killer.max_health - killer.health);
        const double hp_heal = std::min(hp_room, siphon);
        killer.health += hp_heal;
        const double overflow = siphon - hp_heal;
        if (overflow > 0.0) {
            killer.shield = std::min(killer.max_shield, killer.shield + overflow);
        }
    }
    (void)volume_id;
}

void CreativeDeviceEngine::TickDevices(uint32_t volume_id, double delta_seconds, bool minigame_running) {
    if (delta_seconds <= 0.0) return;
    std::lock_guard<std::mutex> lock(mtx_);

    std::vector<std::string> dev_ids;
    dev_ids.reserve(devices_.size());
    for (const auto& [id, dev] : devices_) {
        if (dev.volume_id == volume_id) dev_ids.push_back(id);
    }

    for (const auto& id : dev_ids) {
        auto dit = devices_.find(id);
        if (dit == devices_.end()) continue;
        DeviceInstanceState& dev = dit->second;
        if (dev.cooldown_remaining > 0.0) {
            dev.cooldown_remaining = std::max(0.0, dev.cooldown_remaining - delta_seconds);
        }

        if (!minigame_running || !dev.enabled) continue;

        switch (dev.type) {
        case CreativeDeviceType::TimerDevice: {
            if (dev.timer_running && !dev.timer_paused) {
                dev.timer_elapsed_sec += delta_seconds;
                if (dev.timer_elapsed_sec >= dev.timer_duration_sec) {
                    dev.timer_running = ParseBoolVal(
                        dev.options.count("Loop") ? dev.options["Loop"] : "false");
                    dev.timer_elapsed_sec = 0.0;
                    EmitDeviceEventUnlocked(id, "OnSuccess", "", 0);
                }
            }
            break;
        }
        case CreativeDeviceType::DamageVolume: {
            dev.damage_tick_accum += delta_seconds;
            if (dev.damage_tick_accum >= 1.0) {
                dev.damage_tick_accum -= 1.0;
                const bool bypass_shield = ParseBoolVal(
                    dev.options.count("BypassShield") ? dev.options["BypassShield"] : "false");
                for (auto& [pid, p] : players_) {
                    if (!PointInsideExtents(p.location, dev.location, dev.extents)) continue;
                    double dmg = dev.damage_amount;
                    if (!bypass_shield && p.shield > 0.0) {
                        const double abs = std::min(p.shield, dmg);
                        p.shield -= abs;
                        dmg -= abs;
                    }
                    p.health = std::max(0.0, p.health - dmg);
                    EmitDeviceEventUnlocked(id, "OnPlayerDamaged", pid, 0);
                }
            }
            break;
        }
        case CreativeDeviceType::SentrySpawner: {
            if (!dev.sentry.spawned || !dev.sentry.blackboard.alive) break;
            dev.sentry.blackboard.role = ProjectR::Ai::NpcRole::Henchman;
            dev.sentry.blackboard.npc_id = id;
            dev.sentry.blackboard.anchor_pos = {dev.location.x, dev.location.y, dev.location.z};
            dev.sentry.blackboard.current_pos = dev.sentry.blackboard.anchor_pos;
            dev.sentry.blackboard.time_since_last_shot += delta_seconds;
            dev.sentry.blackboard.threat = {};

            double best_dist = 4500.0;
            for (const auto& [pid, p] : players_) {
                if (p.health <= 0.0) continue;
                const double d = Dist3D(dev.location, p.location);
                if (d < best_dist) {
                    best_dist = d;
                    dev.sentry.blackboard.threat.has_threat = true;
                    dev.sentry.blackboard.threat.threat_id = pid;
                    dev.sentry.blackboard.threat.threat_pos = {p.location.x, p.location.y, p.location.z};
                    dev.sentry.blackboard.threat.distance_units = d;
                    dev.sentry.blackboard.threat.line_of_sight = true;
                }
            }

            dev.sentry.last_decision = ProjectR::Ai::EvaluateNpcBehaviorTree(
                dev.sentry.blackboard, "ch6_plus");
            if (dev.sentry.last_decision.fire_weapon && dev.sentry.blackboard.threat.has_threat) {
                dev.sentry.blackboard.time_since_last_shot = 0.0;
                if (auto pit = players_.find(dev.sentry.blackboard.threat.threat_id); pit != players_.end()) {
                    const double dmg = std::max(0.0, dev.sentry.last_decision.expected_damage);
                    const double shield_abs = std::min(pit->second.shield, dmg);
                    pit->second.shield -= shield_abs;
                    pit->second.health = std::max(0.0, pit->second.health - (dmg - shield_abs));
                }
            }
            break;
        }
        case CreativeDeviceType::SequencerDevice: {
            if (!dev.sequencer_active) break;
            const double prev_x = dev.location.x + dev.sequencer_progress;
            dev.sequencer_progress += dev.sequencer_speed * delta_seconds;
            const double next_x = dev.location.x + dev.sequencer_progress;
            for (const auto& other_id : dev_ids) {
                if (other_id == id) continue;
                auto oit = devices_.find(other_id);
                if (oit == devices_.end() || oit->second.type != CreativeDeviceType::TriggerDevice) continue;
                const double tx = oit->second.location.x;
                if (tx >= prev_x && tx <= next_x &&
                    std::fabs(oit->second.location.y - dev.location.y) <= dev.extents.y) {
                    InvokeFunctionUnlocked(other_id, "Trigger", "", 0);
                }
            }
            if (dev.sequencer_progress >= dev.extents.x * 2.0) {
                dev.sequencer_active = false;
                EmitDeviceEventUnlocked(id, "OnSequenceComplete", "", 0);
            }
            break;
        }
        case CreativeDeviceType::CaptureAreaFlag: {
            const std::string mode = LowerStr(dev.options.count("Mode") ? dev.options["Mode"] : "capture_area");
            if (mode != "flag" && dev.capturing_team > 0 && dev.capture_progress < 1.0) {
                bool team_present = false;
                std::string capturer_id;
                for (const auto& [pid, p] : players_) {
                    if (p.team_index == dev.capturing_team && PointInsideExtents(p.location, dev.location, dev.extents)) {
                        team_present = true;
                        capturer_id = pid;
                        break;
                    }
                }
                if (team_present) {
                    dev.capture_progress = std::min(1.0, dev.capture_progress + delta_seconds * 0.25);
                    if (dev.capture_progress >= 1.0) {
                        EmitDeviceEventUnlocked(id, "OnControlChange", capturer_id, 0);
                    }
                }
            }
            break;
        }
        default:
            break;
        }
    }

    for (auto& [pid, p] : players_) {
        if (p.modifier_remaining_sec > 0.0) {
            p.modifier_remaining_sec = std::max(0.0, p.modifier_remaining_sec - delta_seconds);
            if (p.modifier_remaining_sec == 0.0) {
                p.speed_multiplier = 1.0;
                p.gravity_scale = 1.0;
            }
        }
    }
}

} // namespace ProjectR::Creative
