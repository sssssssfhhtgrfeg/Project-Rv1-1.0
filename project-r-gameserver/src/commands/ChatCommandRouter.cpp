#include "ChatCommandRouter.hpp"
#include "McpLoadoutApplier.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

#ifdef _WIN32
#include "../../ue5_reflection.hpp"
#endif

namespace ProjectR::Commands {

namespace {

std::string ToLower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return s;
}

std::string Trim(const std::string& s) {
    size_t start = 0;
    while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) ++start;
    size_t end = s.size();
    while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) --end;
    return s.substr(start, end - start);
}

std::string CompactKey(const std::string& raw) {
    std::string out;
    out.reserve(raw.size());
    for (unsigned char c : raw) {
        if (std::isalnum(c)) out.push_back(static_cast<char>(std::tolower(c)));
    }
    return out;
}

std::vector<std::string> TokenizeCommand(const std::string& line) {
    std::vector<std::string> tokens;
    std::istringstream iss(line);
    std::string tok;
    while (iss >> tok) {
        tokens.push_back(tok);
    }
    return tokens;
}

bool ParseStrictU32(const std::string& tok, uint32_t& out) {
    if (tok.empty()) return false;
    uint64_t val = 0;
    for (unsigned char c : tok) {
        if (!std::isdigit(c)) return false;
        val = val * 10 + static_cast<uint64_t>(c - '0');
        if (val > 1000000ULL) return false;
    }
    out = static_cast<uint32_t>(val);
    return true;
}

std::string EscapeJsonStr(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        default: out += c; break;
        }
    }
    return out;
}

StwRuntimeHooks BuildDefaultHooks() {
    StwRuntimeHooks h{};
#ifdef _WIN32
    h.spawn_weapon = [](const StwSpawnWeaponRequest& req) -> bool {
        const bool crafted = ProjectR::Server::StwManager::Instance().CraftSchematic(
            req.template_id, 100);
        return crafted;
    };
    h.give_traps = [](const std::string& /*account_id*/,
                      const std::string& template_id,
                      uint32_t /*power_level*/,
                      uint32_t count) -> bool {
        bool ok = true;
        for (uint32_t i = 0; i < std::min<uint32_t>(count, 50); ++i) {
            ok &= ProjectR::Server::StwManager::Instance().PlaceTrap(template_id, 60);
        }
        return ok;
    };
    h.give_material = [](const std::string& /*account_id*/,
                         const std::string& material_id,
                         uint32_t amount) -> bool {
        return ProjectR::Server::StwManager::Instance().GiveMaterial(material_id, amount);
    };
    h.set_ssd_wave = [](uint32_t wave) -> bool {
        return ProjectR::Server::StwManager::Instance().SetWave(wave);
    };
    h.skip_wave = []() -> uint32_t {
        return ProjectR::Server::StwManager::Instance().SkipWave();
    };
    h.reset_base = [](const std::string& account_id) -> bool {
        return ProjectR::Server::StwManager::Instance().ResetBase(account_id);
    };
    h.spawn_husk = [](const std::string& husk_type, uint32_t power_level, uint32_t count) -> bool {
        return ProjectR::Server::BotManager::Instance().SpawnCustomHuskGroup(husk_type, power_level, count);
    };
    h.spawn_msk = []() -> bool {
        return ProjectR::Server::StwManager::Instance().StartMskEncounter();
    };
    h.set_cooldowns = [](bool enabled) {
        ProjectR::Server::StwManager::Instance().SetAbilityCooldownsEnabled(enabled);
    };
    h.set_infinite_energy = [](bool infinite) {
        ProjectR::Server::StwManager::Instance().SetInfiniteEnergy(infinite);
    };
    h.set_power_level = [](uint32_t pl) {
        ProjectR::Server::StwManager::Instance().SetPowerLevelOverride(pl);
    };
    h.spawn_survivor = [](const std::string& display_name) -> uint32_t {
        return ProjectR::Server::StwManager::Instance().SpawnSurvivor(display_name);
    };
    h.rescue_survivor = [](uint32_t survivor_id) -> bool {
        return ProjectR::Server::StwManager::Instance().RescueSurvivor(survivor_id);
    };
    h.spawn_loot_pickup = [](const std::string& kind, const std::string& template_id, uint32_t amount) -> uint32_t {
        return ProjectR::Server::StwManager::Instance().SpawnLootPickup(kind, template_id, amount);
    };
    h.collect_loot = [](uint32_t pickup_id) -> bool {
        return ProjectR::Server::StwManager::Instance().CollectLoot(pickup_id);
    };
#else
    h.spawn_weapon = [](const StwSpawnWeaponRequest&) { return true; };
    h.give_traps = [](const std::string&, const std::string&, uint32_t, uint32_t) { return true; };
    h.give_material = [](const std::string&, const std::string&, uint32_t) { return true; };
    h.set_ssd_wave = [](uint32_t wave) { return wave >= 1 && wave <= 30; };
    h.skip_wave = []() { return 2u; };
    h.reset_base = [](const std::string&) { return true; };
    h.spawn_husk = [](const std::string&, uint32_t, uint32_t count) { return count >= 1 && count <= 50; };
    h.spawn_msk = []() { return true; };
    h.set_cooldowns = [](bool) {};
    h.set_infinite_energy = [](bool) {};
    h.set_power_level = [](uint32_t) {};
    h.max_inventory = [](const std::string&, uint32_t max_slots) { return max_slots <= 240; };
    h.drop_modded_pack = [](const std::string&, const std::vector<std::string>& ids) { return !ids.empty(); };
    h.spawn_survivor = [](const std::string&) { return 1u; };
    h.rescue_survivor = [](uint32_t survivor_id) { return survivor_id > 0; };
    h.spawn_loot_pickup = [](const std::string&, const std::string&, uint32_t amount) { return amount > 0 ? 1u : 0u; };
    h.collect_loot = [](uint32_t pickup_id) { return pickup_id > 0; };
#endif
    return h;
}

} // namespace

ChatCommandRouter::ChatCommandRouter() : hooks_(BuildDefaultHooks()) {}

ChatCommandRouter& ChatCommandRouter::Instance() {
    static ChatCommandRouter inst;
    return inst;
}

void ChatCommandRouter::SetStwHooks(StwRuntimeHooks hooks) {
    hooks_ = std::move(hooks);
}

void ChatCommandRouter::ResetHooksToDefault() {
    hooks_ = BuildDefaultHooks();
}

std::string ChatCommandRouter::ResolveStwWeaponTemplateId(const std::string& raw_query) {
    const std::string q = Trim(raw_query);
    if (q.empty()) return "";
    if (q.rfind("WID_", 0) == 0 || q.rfind("Weapon:", 0) == 0) return q;
    const std::string key = CompactKey(q);
    if (key == "nocturno") return "WID_Assault_AutoHigh_Nocturno_R_Ore_T05";
    if (key == "gravedigger") return "WID_Assault_Auto_Halloween_SR_Ore_T05";
    if (key == "foundersrevolt" || key == "revolt") return "WID_Pistol_FoundersRevolt_R_Ore_T04";
    if (key == "xenonbow" || key == "xenon") return "WID_Bow_Neon_SR_Crystal_T05";
    if (key == "vacuumtubebow") return "WID_Bow_VacuumTube_SR_Crystal_T05";
    if (key == "potshot") return "WID_Launcher_Proximity_SR_Crystal_T05";
    if (key == "plasmaticdischarger" || key == "discharger") return "WID_Launcher_Plasmatic_SR_Crystal_T05";
    if (key == "stormkingswrath" || key == "wrath") return "WID_Launcher_StormKing_SR_Crystal_T05";
    if (key == "stormkingsscourge" || key == "scourge") return "WID_Assault_StormKing_SR_Crystal_T05";
    if (key == "stormkingsravager" || key == "ravager") return "WID_Edged_StormKing_SR_Crystal_T05";
    if (key == "stormkingsfury" || key == "fury") return "WID_Blunt_StormKing_SR_Crystal_T05";
    if (key == "siegebreaker") return "WID_Assault_AutoHigh_R_Ore_T05";
    if (McpLoadoutApplier::IsSafeIdentifier(q, 96)) {
        return "WID_" + q;
    }
    return "";
}

std::string ChatCommandRouter::ResolveStwTrapTemplateId(const std::string& raw_query) {
    const std::string q = Trim(raw_query);
    if (q.empty()) return "";
    if (q.rfind("TID_", 0) == 0 || q.rfind("Trap:", 0) == 0) return q;
    const std::string key = CompactKey(q);
    if (key == "ceilingelectric" || key == "cef" || key == "electricfield") {
        return "TID_Ceiling_Electric_A_T05";
    }
    if (key == "gastrap" || key == "gas") return "TID_Ceiling_Gas_A_T05";
    if (key == "ceilingdroptrap" || key == "droptrap" || key == "tiretrap") {
        return "TID_Ceiling_Drop_A_T05";
    }
    if (key == "broadside") return "TID_Wall_Cannon_Broadside_T05";
    if (key == "walldarts" || key == "darts") return "TID_Wall_Darts_A_T05";
    if (key == "soundwall") return "TID_Wall_Sound_T05";
    if (key == "floorlauncher") return "TID_Floor_Launcher_A_T05";
    if (key == "walllauncher") return "TID_Wall_Launcher_A_T05";
    if (key == "floorfreeze" || key == "freeze") return "TID_Floor_Freeze_A_T05";
    if (key == "tarpit") return "TID_Floor_TarPit_T05";
    if (key == "antiair" || key == "aat") return "TID_Floor_AntiAir_T05";
    if (McpLoadoutApplier::IsSafeIdentifier(q, 96)) {
        return "TID_" + q;
    }
    return "";
}

bool ChatCommandRouter::IsValidElement(const std::string& element, std::string& normalized_out) {
    const std::string low = ToLower(Trim(element));
    if (low == "energy" || low == "fire" || low == "water" || low == "nature" || low == "physical") {
        normalized_out = low;
        return true;
    }
    return false;
}

bool ChatCommandRouter::IsValidHuskClass(const std::string& raw_husk, std::string& normalized_out) {
    const std::string low = ToLower(Trim(raw_husk));
    if (low == "smasher" || low == "taker" || low == "blaster" || low == "flinger" || low == "husk") {
        normalized_out = low;
        return true;
    }
    return false;
}

std::vector<std::string> ChatCommandRouter::BuildStwPerks(const std::string& element, bool godroll) {
    const std::string elem_perk = "Alteration_Element_" + element;
    if (!godroll) {
        return {elem_perk, "Alteration_Damage_T03", "Alteration_ReloadSpeed_T03"};
    }
    return {
        elem_perk,
        "Alteration_CritRating_T05",
        "Alteration_CritDamage_T05",
        "Alteration_Damage_T05",
        "Alteration_ReloadSpeed_T05",
    };
}

ChatCommandResponse ChatCommandRouter::Execute(const SessionContext& ctx,
                                               const std::string& raw_command_line) const {
    ChatCommandResponse res{};
    const std::string trimmed = Trim(raw_command_line);
    if (trimmed.empty() || (trimmed[0] != '/' && trimmed[0] != '!')) {
        res.status = "not_a_command";
        res.reply = "Commands must start with '/' or '!'.";
        return res;
    }

    auto tokens = TokenizeCommand(trimmed.substr(1));
    if (tokens.empty()) {
        res.status = "empty_command";
        res.reply = "Empty command.";
        return res;
    }

    const std::string verb = ToLower(tokens[0]);
    const std::string acct = ctx.account_id.empty() ? "ProjectR_OfflineUser" : ctx.account_id;
    auto& locker = McpLoadoutApplier::Instance();

    // ------------------------------------------------------------------------
    // 1. Live Locker & Cosmetic Commands (Lobby & In-Match)
    // ------------------------------------------------------------------------
    if (verb == "skin" || verb == "backbling" || verb == "pickaxe" || verb == "emote") {
        if (tokens.size() < 2) {
            res.status = "invalid_args";
            res.reply = "Usage: /" + verb + " <cosmetic_name_or_id>";
            return res;
        }
        std::string query;
        for (size_t i = 1; i < tokens.size(); ++i) {
            if (i > 1) query += ' ';
            query += tokens[i];
        }
        const std::string slot = (verb == "skin")      ? "Character"
                               : (verb == "backbling") ? "Backpack"
                               : (verb == "pickaxe")   ? "Pickaxe"
                                                       : "Dance";
        const auto swap = locker.ApplySlotAndSync(acct, slot, query, ctx.build_version);
        res.ok = swap.ok;
        res.status = swap.ok ? "ok" : "invalid_cosmetic";
        res.reply = swap.message;
        if (!swap.resolved_template_id.empty()) {
            res.affected_ids.push_back(swap.resolved_template_id);
        }
        return res;
    }

    if (verb == "preset") {
        if (tokens.size() < 3) {
            res.status = "invalid_args";
            res.reply = "Usage: /preset <save|load> <name>";
            return res;
        }
        const std::string action = ToLower(tokens[1]);
        const std::string name = tokens[2];
        if (action == "save") {
            const auto op = locker.SavePreset(acct, name);
            res.ok = op.ok;
            res.status = op.ok ? "ok" : "invalid_preset";
            res.reply = op.message;
            return res;
        }
        if (action == "load") {
            const auto op = locker.LoadPreset(acct, name, ctx.build_version);
            res.ok = op.ok;
            res.status = op.ok ? "ok" : "preset_not_found";
            res.reply = op.message;
            return res;
        }
        res.status = "invalid_args";
        res.reply = "Preset action must be 'save' or 'load'.";
        return res;
    }

    // ------------------------------------------------------------------------
    // 2. Save the World Sandbox Commands (Permission-Gated in Public Online)
    // ------------------------------------------------------------------------
    const bool is_sandbox_cmd =
        (verb == "giveweapon" || verb == "givetraps" || verb == "givemats" ||
         verb == "ssdwave" || verb == "skipwave" || verb == "resetbase" ||
         verb == "spawnhusk" || verb == "spawnmsk" ||
         verb == "cooldowns" || verb == "energy" || verb == "setpl" ||
         verb == "stwmax" || verb == "dropmodded" ||
         verb == "survivor" || verb == "rescuesurvivor" ||
         verb == "loot" || verb == "collectloot");

    if (!is_sandbox_cmd) {
        res.status = "unknown_command";
        res.reply = "Unknown command: /" + verb;
        return res;
    }

    if (!ctx.CanUseSandboxCheats()) {
        res.ok = false;
        res.status = "forbidden_public_multiplayer";
        res.reply = "Command /" + verb + " is restricted to server admins or private/offline sandbox sessions.";
        return res;
    }

    if (verb == "giveweapon") {
        if (tokens.size() < 4 || tokens.size() > 5) {
            res.status = "invalid_args";
            res.reply = "Usage: /giveweapon <wid_or_name> <pl> <energy|fire|water|nature|physical> [godroll]";
            return res;
        }
        const std::string wid = ResolveStwWeaponTemplateId(tokens[1]);
        uint32_t pl = 0;
        std::string element;
        if (wid.empty() || !ParseStrictU32(tokens[2], pl) || pl < 1 || pl > 145 ||
            !IsValidElement(tokens[3], element)) {
            res.status = "invalid_args";
            res.reply = "Invalid weapon ID, PL (1-145), or element (energy|fire|water|nature|physical).";
            return res;
        }
        bool godroll = false;
        if (tokens.size() == 5) {
            const std::string flag = ToLower(tokens[4]);
            if (flag == "godroll" || flag == "true" || flag == "1") {
                godroll = true;
            } else {
                res.status = "invalid_args";
                res.reply = "Optional 4th parameter must be 'godroll'.";
                return res;
            }
        }

        StwSpawnWeaponRequest req;
        req.account_id = acct;
        req.template_id = wid;
        req.power_level = pl;
        req.element = element;
        req.godroll = godroll;
        req.perks = BuildStwPerks(element, godroll);

        const bool spawned = hooks_.spawn_weapon ? hooks_.spawn_weapon(req) : false;
        if (!spawned) {
            res.status = "runtime_failed";
            res.reply = "Failed to spawn schematic instance into theater0 backpack.";
            return res;
        }

        // Persist into backend theater0 profile via McpLoadoutApplier.
        (void)locker.SyncStwBackpackSpawn(acct, wid, 1, pl, element, godroll);
        res.ok = true;
        res.status = "ok";
        res.affected_ids.push_back(wid);
        std::ostringstream msg;
        msg << "Spawned " << wid << " (PL " << pl << ", " << element
            << (godroll ? ", GODROLL 5xLegendary" : "") << ") into theater0 backpack.";
        res.reply = msg.str();
        return res;
    }

    if (verb == "givetraps") {
        if (tokens.size() < 2 || tokens.size() > 3) {
            res.status = "invalid_args";
            res.reply = "Usage: /givetraps <trap_type> <count>";
            return res;
        }
        const std::string tid = ResolveStwTrapTemplateId(tokens[1]);
        uint32_t count = 50;
        if (tokens.size() == 3 && !ParseStrictU32(tokens[2], count)) {
            res.status = "invalid_args";
            res.reply = "Trap count must be a positive integer (1-200).";
            return res;
        }
        if (tid.empty() || count < 1 || count > 200) {
            res.status = "invalid_args";
            res.reply = "Invalid trap type or count (1-200).";
            return res;
        }
        const bool granted = hooks_.give_traps ? hooks_.give_traps(acct, tid, 144, count) : false;
        if (granted) {
            (void)locker.SyncStwBackpackSpawn(acct, tid, count, 144, "physical", true);
        }
        res.ok = granted;
        res.status = granted ? "ok" : "runtime_failed";
        if (granted) res.affected_ids.push_back(tid);
        res.reply = granted
                        ? ("Granted " + std::to_string(count) + "x " + tid + " (PL 144) to theater0 backpack.")
                        : "Failed to grant STW traps.";
        return res;
    }

    if (verb == "givemats") {
        uint32_t amount = 5000;
        if (tokens.size() >= 2) {
            if (!ParseStrictU32(tokens[1], amount) || amount < 1) {
                res.status = "invalid_args";
                res.reply = "Usage: /givemats <amount>";
                return res;
            }
            amount = std::clamp<uint32_t>(amount, 1, 5000);
        }
        static const char* kMatIds[] = {
            "WorldItemData:WoodItemData",
            "WorldItemData:StoneItemData",
            "WorldItemData:MetalItemData",
            "Ingredient:Ingredient_Crystal_Shadowshard_T05",
            "Ingredient:Ingredient_Ore_Brightcore_T05",
        };
        bool all_ok = true;
        for (const char* mat_id : kMatIds) {
            if (hooks_.give_material) {
                all_ok &= hooks_.give_material(acct, mat_id, amount);
            }
            (void)locker.SyncStwBackpackSpawn(acct, mat_id, amount, 130, "physical", false);
            res.affected_ids.emplace_back(mat_id);
        }
        res.ok = all_ok;
        res.status = all_ok ? "ok" : "runtime_failed";
        res.reply = "Granted " + std::to_string(amount) +
                    "x Wood, Stone, Metal, Sunbeam, and Brightcore to theater0 backpack.";
        return res;
    }

    if (verb == "ssdwave") {
        uint32_t wave = 0;
        if (tokens.size() < 2 || !ParseStrictU32(tokens[1], wave) || wave < 1 || wave > 30) {
            res.status = "invalid_args";
            res.reply = "Usage: /ssdwave <1-30>";
            return res;
        }
        const bool ok = hooks_.set_ssd_wave ? hooks_.set_ssd_wave(wave) : false;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? ("SSD / Endurance wave set to Wave " + std::to_string(wave) + "/30.")
                       : "Failed to set SSD wave.";
        return res;
    }

    if (verb == "skipwave") {
        const uint32_t next_wave = hooks_.skip_wave ? hooks_.skip_wave() : 0;
        res.ok = next_wave > 0;
        res.status = res.ok ? "ok" : "runtime_failed";
        res.reply = res.ok ? ("Skipped active wave -> Advanced to Wave " + std::to_string(next_wave) + ".")
                           : "Failed to skip wave.";
        return res;
    }

    if (verb == "resetbase") {
        const bool ok = hooks_.reset_base ? hooks_.reset_base(acct) : false;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? "Storm Shield base & transient structures reset." : "Failed to reset base.";
        return res;
    }

    if (verb == "spawnhusk") {
        if (tokens.size() < 4) {
            res.status = "invalid_args";
            res.reply = "Usage: /spawnhusk <smasher|taker|blaster|flinger|husk> <pl> <count>";
            return res;
        }
        std::string husk_cls;
        uint32_t pl = 0;
        uint32_t count = 0;
        if (!IsValidHuskClass(tokens[1], husk_cls) ||
            !ParseStrictU32(tokens[2], pl) || pl < 1 || pl > 160 ||
            !ParseStrictU32(tokens[3], count) || count < 1 || count > 50) {
            res.status = "invalid_args";
            res.reply = "Usage: /spawnhusk <smasher|taker|blaster|flinger|husk> <pl 1-160> <count 1-50>";
            return res;
        }
        const bool ok = hooks_.spawn_husk ? hooks_.spawn_husk(husk_cls, pl, count) : false;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? ("Spawned " + std::to_string(count) + "x PL " + std::to_string(pl) + " " + husk_cls + ".")
                       : "Failed to spawn husks.";
        return res;
    }

    if (verb == "spawnmsk") {
        const bool ok = hooks_.spawn_msk ? hooks_.spawn_msk() : false;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? "Mythic Storm King (MSK) encounter initiated (Crystal Phase)."
                       : "Failed to initiate Mythic Storm King encounter.";
        return res;
    }

    if (verb == "cooldowns") {
        if (tokens.size() < 2) {
            res.status = "invalid_args";
            res.reply = "Usage: /cooldowns <on|off>";
            return res;
        }
        const std::string mode = ToLower(tokens[1]);
        if (mode != "on" && mode != "off") {
            res.status = "invalid_args";
            res.reply = "Usage: /cooldowns <on|off>";
            return res;
        }
        const bool enabled = (mode == "on");
        if (hooks_.set_cooldowns) hooks_.set_cooldowns(enabled);
        res.ok = true;
        res.status = "ok";
        res.reply = enabled ? "Ability cooldowns restored to normal." : "Ability cooldowns disabled (sandbox 0s cooldown).";
        return res;
    }

    if (verb == "energy") {
        if (tokens.size() < 2) {
            res.status = "invalid_args";
            res.reply = "Usage: /energy <inf|normal>";
            return res;
        }
        const std::string mode = ToLower(tokens[1]);
        if (mode != "inf" && mode != "normal") {
            res.status = "invalid_args";
            res.reply = "Usage: /energy <inf|normal>";
            return res;
        }
        const bool infinite = (mode == "inf");
        if (hooks_.set_infinite_energy) hooks_.set_infinite_energy(infinite);
        res.ok = true;
        res.status = "ok";
        res.reply = infinite ? "Infinite Energy enabled." : "Energy restored to normal.";
        return res;
    }

    if (verb == "setpl") {
        uint32_t pl = 0;
        if (tokens.size() < 2 || !ParseStrictU32(tokens[1], pl) || pl < 1 || pl > 145) {
            res.status = "invalid_args";
            res.reply = "Usage: /setpl <1-145>";
            return res;
        }
        if (hooks_.set_power_level) hooks_.set_power_level(pl);
        res.ok = true;
        res.status = "ok";
        res.reply = "F.O.R.T. Power Level override set to PL " + std::to_string(pl) + ".";
        return res;
    }

    if (verb == "stwmax") {
        if (!ctx.CanUseSandboxCheats()) {
            res.ok = false;
            res.status = "forbidden_public_multiplayer";
            res.reply = "Blocked: !stwmax is restricted to Offline / Sandbox sessions.";
            return res;
        }
        const bool ok = hooks_.max_inventory ? hooks_.max_inventory(ctx.account_id, 240) : true;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok
            ? "STW Max Inventory refilled (240 Backpack cap, PL 144/145 ready)."
            : "Failed to refill STW Max Inventory.";
        return res;
    }

    if (verb == "dropmodded") {
        if (!ctx.CanUseSandboxCheats()) {
            res.ok = false;
            res.status = "forbidden_public_multiplayer";
            res.reply = "Blocked: !dropmodded is restricted to Offline / Sandbox sessions.";
            return res;
        }
        const std::vector<std::string> pack = {
            "WID_Assault_Auto_Founders_SR_Crystal_T05",
            "WID_Assault_GraveDigger_R_Crystal_T05",
            "WID_Launcher_Pumpkin_R_Ore_T05",
            "WID_Launcher_StormKing_WRATH_Ore_T05",
            "WID_Edged_Sword_StormKing_Crystal_T05",
        };
        const bool ok = hooks_.drop_modded_pack ? hooks_.drop_modded_pack(ctx.account_id, pack) : true;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.affected_ids = pack;
        res.reply = ok
            ? "Dropped modded pack pickups: Nocturno, Grave Digger, Jack-O-Launcher, MSK Wrath, MSK Ravager."
            : "Failed to spawn modded pickup pack.";
        return res;
    }

    if (verb == "survivor") {
        std::string name;
        for (size_t i = 1; i < tokens.size(); ++i) {
            if (!name.empty()) name += ' ';
            name += tokens[i];
        }
        const uint32_t id = hooks_.spawn_survivor ? hooks_.spawn_survivor(name) : 0;
        const bool ok = id != 0;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? ("Spawned STW survivor #" + std::to_string(id) + ".")
                       : "Failed to spawn STW survivor.";
        if (ok) res.affected_ids.push_back("Survivor:" + std::to_string(id));
        return res;
    }

    if (verb == "rescuesurvivor") {
        if (tokens.size() != 2) {
            res.status = "invalid_args";
            res.reply = "Usage: /rescuesurvivor <survivor_id>";
            return res;
        }
        uint32_t id = 0;
        if (!ParseStrictU32(tokens[1], id) || id == 0) {
            res.status = "invalid_args";
            res.reply = "survivor_id must be a positive number.";
            return res;
        }
        const bool ok = hooks_.rescue_survivor ? hooks_.rescue_survivor(id) : false;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? ("Rescued survivor #" + std::to_string(id) + ". +2 BluGlo.")
                       : ("Survivor #" + std::to_string(id) + " is not active.");
        return res;
    }

    if (verb == "loot") {
        std::string kind = (tokens.size() >= 2) ? ToLower(tokens[1]) : "bluglo";
        std::string template_id = "WorldItem:Bluglo";
        uint32_t amount = 2;
        if (kind == "ammo") {
            template_id = "WorldItem:AmmoBox";
            amount = 150;
        } else if (kind == "wood") {
            template_id = "WorldItem:Wood";
            amount = 100;
        } else if (kind == "stone") {
            template_id = "WorldItem:Stone";
            amount = 100;
        } else if (kind == "metal") {
            template_id = "WorldItem:Metal";
            amount = 100;
        } else if (kind == "potion" || kind == "shieldpotion" || kind == "consumable") {
            kind = "consumable";
            template_id = "WorldItem:ShieldPotion";
            amount = 1;
        } else if (kind == "chest") {
            template_id = "WorldItem:TreasureChest";
            amount = 1;
        } else if (kind != "bluglo") {
            res.status = "invalid_args";
            res.reply = "Usage: /loot <bluglo|ammo|wood|stone|metal|potion|chest>";
            return res;
        }
        const uint32_t id = hooks_.spawn_loot_pickup
            ? hooks_.spawn_loot_pickup(kind, template_id, amount)
            : 0;
        const bool ok = id != 0;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? ("Spawned STW loot pickup #" + std::to_string(id) + " (" +
                          template_id + " x" + std::to_string(amount) + ").")
                       : "Failed to spawn STW loot pickup.";
        if (ok) res.affected_ids.push_back(template_id);
        return res;
    }

    if (verb == "collectloot") {
        if (tokens.size() != 2) {
            res.status = "invalid_args";
            res.reply = "Usage: /collectloot <pickup_id>";
            return res;
        }
        uint32_t id = 0;
        if (!ParseStrictU32(tokens[1], id) || id == 0) {
            res.status = "invalid_args";
            res.reply = "pickup_id must be a positive number.";
            return res;
        }
        const bool ok = hooks_.collect_loot ? hooks_.collect_loot(id) : false;
        res.ok = ok;
        res.status = ok ? "ok" : "runtime_failed";
        res.reply = ok ? ("Collected loot pickup #" + std::to_string(id) + ".")
                       : ("Loot pickup #" + std::to_string(id) + " is not active.");
        return res;
    }

    (void)EscapeJsonStr;
    return res;
}

} // namespace ProjectR::Commands
