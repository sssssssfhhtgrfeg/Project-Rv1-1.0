#include "../ue5_reflection.hpp"
#include "../gameplay_data.hpp"
#include <cassert>
#include <cmath>
#include <iostream>
#include <limits>
#include <string>

int main() {
    using namespace ProjectR::Gameplay;
    using namespace ProjectR::Server;
    using ProjectR::UE5::FVector;

    // 1. Real weapon stats lookup + damage falloff + headshot multiplier
    const WeaponStats* scar = LookupWeaponStats("WID_Assault_AutoHigh_Athena_SR_Ore_T03");
    assert(scar != nullptr);
    assert(std::fabs(scar->damage - 36.0) < 0.001);
    assert(std::fabs(ComputeWeaponDamage(*scar, 1000.0, false) - 36.0) < 0.001);
    assert(std::fabs(ComputeWeaponDamage(*scar, 1000.0, true) - 54.0) < 0.001);
    assert(ComputeWeaponDamage(*scar, 15000.0, false) < 36.0);

    const WeaponStats* pump = LookupWeaponStats("WID_Shotgun_Standard_Athena_SR_Ore_T03");
    assert(pump != nullptr);
    assert(pump->min_shot_interval_sec > 1.4);

    const WeaponStats* smg = LookupWeaponStats("WID_SMG_Athena_R_Ore_T03");
    assert(smg != nullptr);
    assert(smg->fire_rate_per_sec == 10.0);

    // 2. Era-aware map spawn points (non-origin, distinct POIs, deterministic non-overlapping slots)
    const auto ch1_p0 = PickServerSpawnPoint("ch1_late", false, 0, false);
    const auto ch1_p1 = PickServerSpawnPoint("ch1_late", false, 1, false);
    const auto ch1_warmup = PickServerSpawnPoint("ch1_late", false, 0, true);
    const auto ch5_p0 = PickServerSpawnPoint("ch5", false, 0, false);
    const auto stw_p0 = PickServerSpawnPoint("ch5", true, 0, false);
    assert(ch1_p0.position.X != ch1_p1.position.X || ch1_p0.position.Y != ch1_p1.position.Y);
    assert(ch1_warmup.is_warmup);
    assert(std::string(ch5_p0.era_id) == "ch5");
    assert(stw_p0.is_stw_objective);

    // 3. Re-Hello must NOT reset baseline position (PR #33 security fix)
    auto& shield = ServerShield::Instance();
    const std::string p = "test_player_rehello";
    const FVector initial{ch1_p0.position.X, ch1_p0.position.Y, ch1_p0.position.Z};
    const FVector returned1 = shield.HandlePlayerHello(p, initial, 10.0);
    assert(returned1.X == initial.X && returned1.Y == initial.Y);

    const FVector evil_spawn{99999.0, 99999.0, 5000.0};
    const FVector returned2 = shield.HandlePlayerHello(p, evil_spawn, 11.0);
    assert(returned2.X == initial.X && returned2.Y == initial.Y);

    // 4. Reject NaN / Inf / out-of-bounds positions
    const double nan = std::numeric_limits<double>::quiet_NaN();
    const double inf = std::numeric_limits<double>::infinity();
    assert(!shield.SyncAuthoritativePosition(p, {nan, 0.0, 0.0}, 12.0, 2));
    assert(!shield.SyncAuthoritativePosition(p, {inf, 0.0, 0.0}, 12.0, 2));
    assert(!shield.SyncAuthoritativePosition(p, {500000.0, 0.0, 0.0}, 12.0, 2));

    // 5. Monotonic tick guard prevents stale tick overwrite (PR #33 bug fix)
    assert(shield.SyncAuthoritativePosition(p, {initial.X + 200.0, initial.Y, initial.Z}, 12.0, 10));
    assert(!shield.ApproveRespawn(p, {0.0, 0.0, 1000.0}, 12.5, 9));
    FVector out_pos{};
    double out_t = 0.0;
    uint64_t out_tick = 0;
    assert(shield.GetLastKnownPosition(p, out_pos, out_t, out_tick));
    assert(out_tick == 10);
    assert(out_t == 12.0);
    assert(std::fabs(out_pos.X - (initial.X + 200.0)) < 0.001);

    // 6. LastMoveTime refresh prevents inflated-delta speed hacks (PR #33 bug fix)
    assert(shield.SyncAuthoritativePosition(p, {initial.X + 300.0, initial.Y, initial.Z}, 20.0, 11));
    // Attempt 1500 units in 0.1s (15,000 u/s >> 2,400 u/s) -> must reject
    assert(!shield.ValidateAuthoritativeStep(p, {initial.X + 1800.0, initial.Y, initial.Z}, 20.1, 12));
    // Legit 100 units in 0.1s (1,000 u/s) -> must allow
    assert(shield.ValidateAuthoritativeStep(p, {initial.X + 400.0, initial.Y, initial.Z}, 20.1, 12));

    // 7. Weapon-specific fire-rate check
    assert(!shield.ValidateFireRateForWeapon(p, "WID_Shotgun_Standard_Athena_SR_Ore_T03", 0.25));
    assert(shield.ValidateFireRateForWeapon(p, "WID_Shotgun_Standard_Athena_SR_Ore_T03", 1.50));
    assert(shield.ValidateFireRateForWeapon(p, "WID_SMG_Athena_R_Ore_T03", 0.10));
    assert(!shield.ValidateFireRateForWeapon(p, "WID_SMG_Athena_R_Ore_T03", 0.02));

    assert(shield.BlockedViolations() >= 6);
    std::cout << "[PASS] net_integration_test (violations blocked=" << shield.BlockedViolations() << ")\n";
    return 0;
}
