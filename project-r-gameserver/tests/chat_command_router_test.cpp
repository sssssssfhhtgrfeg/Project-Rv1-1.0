#include "../src/commands/ChatCommandRouter.hpp"
#include "../src/commands/McpLoadoutApplier.hpp"

#include <cassert>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

using namespace ProjectR::Commands;

int main() {
    auto& locker = McpLoadoutApplier::Instance();
    auto& router = ChatCommandRouter::Instance();
    locker.ResetForTests();
    router.ResetHooksToDefault();

    std::vector<std::pair<std::string, std::string>> http_posts;
    locker.SetBackendTransport([&](const std::string& path, const std::string& body, std::string*) -> bool {
        http_posts.emplace_back(path, body);
        return true;
    });

    // 1. Live locker swaps (/skin, /backbling, /pickaxe, /emote) + backend sync + /preset save/load
    SessionContext player_ctx;
    player_ctx.account_id = "Tester_01";
    player_ctx.is_public_multiplayer = true;
    player_ctx.is_admin = false;
    player_ctx.allow_sandbox_cheats = false;

    auto r_skin = router.Execute(player_ctx, "/skin renegade_raider");
    assert(r_skin.ok);
    assert(r_skin.affected_ids.size() == 1);
    assert(r_skin.affected_ids[0] == "AthenaCharacter:CID_028_Athena_Commando_F");

    auto r_bb = router.Execute(player_ctx, "/backbling black_shield");
    assert(r_bb.ok);
    assert(r_bb.affected_ids[0] == "AthenaBackpack:BID_004_BlackKnight");

    auto r_axe = router.Execute(player_ctx, "/pickaxe raiders_revenge");
    assert(r_axe.ok);
    assert(r_axe.affected_ids[0] == "AthenaPickaxe:Pickaxe_Lockjaw");

    auto r_emote = router.Execute(player_ctx, "/emote floss");
    assert(r_emote.ok);
    assert(r_emote.affected_ids[0] == "AthenaDance:EID_Floss");

    assert(locker.GetActiveLoadout("Tester_01").character_id == "AthenaCharacter:CID_028_Athena_Commando_F");
    assert(http_posts.size() == 4);
    assert(http_posts[0].first == "/api/projectr/locker/equip");

    auto r_save = router.Execute(player_ctx, "/preset save og_combo");
    assert(r_save.ok);

    // Swap skin temporarily then restore saved preset
    assert(router.Execute(player_ctx, "/skin CID_035_Athena_Commando_M_Medieval").ok);
    assert(locker.GetActiveLoadout("Tester_01").character_id == "AthenaCharacter:CID_035_Athena_Commando_M_Medieval");

    auto r_load = router.Execute(player_ctx, "/preset load og_combo");
    assert(r_load.ok);
    assert(locker.GetActiveLoadout("Tester_01").character_id == "AthenaCharacter:CID_028_Athena_Commando_F");

    // 2. Public multiplayer non-admin permission guard blocks all STW sandbox cheat commands
    const std::vector<std::string> blocked_cmds = {
        "/giveweapon nocturno 144 energy godroll",
        "/givetraps ceiling_electric 50",
        "/givemats 5000",
        "/ssdwave 15",
        "/skipwave",
        "/resetbase",
        "/spawnhusk smasher 140 5",
        "/spawnmsk",
        "/cooldowns off",
        "/energy inf",
        "/setpl 145",
    };
    for (const auto& cmd : blocked_cmds) {
        auto blocked = router.Execute(player_ctx, cmd);
        assert(!blocked.ok);
        assert(blocked.status == "forbidden_public_multiplayer");
    }

    // 3. Private/offline sandbox mode (or public multiplayer admin) allows STW sandbox commands & validates inputs
    struct CapturedStw {
        std::vector<StwSpawnWeaponRequest> weapons;
        int traps_total = 0;
        std::vector<std::pair<std::string, uint32_t>> mats;
        uint32_t wave = 1;
        bool base_reset = false;
        std::string last_husk;
        bool msk_started = false;
        bool cooldowns_enabled = true;
        bool infinite_energy = false;
        uint32_t pl_override = 130;
    } cap;

    StwRuntimeHooks hooks;
    hooks.spawn_weapon = [&](const StwSpawnWeaponRequest& req) {
        cap.weapons.push_back(req);
        return true;
    };
    hooks.give_traps = [&](const std::string&, const std::string&, uint32_t, uint32_t count) {
        cap.traps_total += static_cast<int>(count);
        return true;
    };
    hooks.give_material = [&](const std::string&, const std::string& mat_id, uint32_t amount) {
        cap.mats.emplace_back(mat_id, amount);
        return true;
    };
    hooks.set_ssd_wave = [&](uint32_t w) {
        cap.wave = w;
        return true;
    };
    hooks.skip_wave = [&]() {
        cap.wave += 1;
        return cap.wave;
    };
    hooks.reset_base = [&](const std::string&) {
        cap.base_reset = true;
        return true;
    };
    hooks.spawn_husk = [&](const std::string& h, uint32_t, uint32_t) {
        cap.last_husk = h;
        return true;
    };
    hooks.spawn_msk = [&]() {
        cap.msk_started = true;
        return true;
    };
    hooks.set_cooldowns = [&](bool on) { cap.cooldowns_enabled = on; };
    hooks.set_infinite_energy = [&](bool inf) { cap.infinite_energy = inf; };
    hooks.set_power_level = [&](uint32_t pl) { cap.pl_override = pl; };
    router.SetStwHooks(hooks);

    SessionContext sandbox_ctx;
    sandbox_ctx.account_id = "ProjectR_OfflineUser";
    sandbox_ctx.is_public_multiplayer = false;
    sandbox_ctx.is_stw_mode = true;

    auto rw = router.Execute(sandbox_ctx, "/giveweapon nocturno 144 energy godroll");
    assert(rw.ok);
    assert(cap.weapons.size() == 1);
    assert(cap.weapons[0].template_id == "WID_Assault_AutoHigh_Nocturno_R_Ore_T05");
    assert(cap.weapons[0].power_level == 144);
    assert(cap.weapons[0].element == "energy");
    assert(cap.weapons[0].godroll == true);
    assert(cap.weapons[0].perks.size() == 5);

    assert(!router.Execute(sandbox_ctx, "/giveweapon nocturno 999 energy").ok);
    assert(!router.Execute(sandbox_ctx, "/giveweapon nocturno 130 plasma").ok);

    assert(router.Execute(sandbox_ctx, "/givetraps ceiling_electric 50").ok);
    assert(cap.traps_total == 50);

    assert(router.Execute(sandbox_ctx, "/givemats 5000").ok);
    assert(cap.mats.size() == 5);
    for (const auto& m : cap.mats) {
        assert(m.second == 5000);
    }

    assert(router.Execute(sandbox_ctx, "/ssdwave 22").ok);
    assert(cap.wave == 22);
    assert(router.Execute(sandbox_ctx, "/skipwave").ok);
    assert(cap.wave == 23);
    assert(!router.Execute(sandbox_ctx, "/ssdwave 31").ok);

    assert(router.Execute(sandbox_ctx, "/resetbase").ok);
    assert(cap.base_reset);

    assert(router.Execute(sandbox_ctx, "/spawnhusk smasher 140 6").ok);
    assert(cap.last_husk == "smasher");
    assert(!router.Execute(sandbox_ctx, "/spawnhusk dragon 140 6").ok);

    assert(router.Execute(sandbox_ctx, "/spawnmsk").ok);
    assert(cap.msk_started);

    assert(router.Execute(sandbox_ctx, "/cooldowns off").ok);
    assert(!cap.cooldowns_enabled);
    assert(router.Execute(sandbox_ctx, "/energy inf").ok);
    assert(cap.infinite_energy);
    assert(router.Execute(sandbox_ctx, "/setpl 145").ok);
    assert(cap.pl_override == 145);
    assert(!router.Execute(sandbox_ctx, "/setpl 200").ok);

    // Public admin override succeeds too
    SessionContext admin_pub = player_ctx;
    admin_pub.is_admin = true;
    assert(router.Execute(admin_pub, "/setpl 130").ok);

    // !stwmax and !dropmodded blocked for public non-admin players, allowed in sandbox
    auto blocked_max = router.Execute(player_ctx, "!stwmax");
    assert(!blocked_max.ok);
    assert(blocked_max.status == "forbidden_public_multiplayer");
    auto blocked_drop = router.Execute(player_ctx, "!dropmodded");
    assert(!blocked_drop.ok);
    assert(blocked_drop.status == "forbidden_public_multiplayer");

    bool max_called = false;
    size_t dropped_count = 0;
    hooks.max_inventory = [&](const std::string&, uint32_t cap_slots) {
        max_called = (cap_slots == 240);
        return max_called;
    };
    hooks.drop_modded_pack = [&](const std::string&, const std::vector<std::string>& ids) {
        dropped_count = ids.size();
        return dropped_count == 5;
    };
    router.SetStwHooks(hooks);

    assert(router.Execute(sandbox_ctx, "!stwmax").ok);
    assert(max_called);
    auto drop_res = router.Execute(sandbox_ctx, "!dropmodded");
    assert(drop_res.ok);
    assert(dropped_count == 5);
    assert(drop_res.affected_ids.size() == 5);

    std::cout << "chat_command_router_test: PASS (locker swaps, presets, STW sandbox & permission gates verified)\n";
    return 0;
}
