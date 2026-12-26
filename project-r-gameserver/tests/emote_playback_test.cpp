#include "src/portal/EmotePlayback.hpp"

#include <cstddef>
#include <iostream>

using namespace ProjectR::UE5;

static_assert(offsetof(ServerPlayEmoteItemParams, EmoteAsset) == 0,
              "EmoteAsset must be the first ProcessEvent parameter");
static_assert(offsetof(ServerPlayEmoteItemParams, EmoteRandomNumber) == sizeof(void*),
              "RandomNumber must follow the asset pointer");
static_assert(sizeof(ServerPlayEmoteItemParams) == sizeof(void*) * 2,
              "ServerPlayEmoteItem params are two pointer-sized slots");
static_assert(offsetof(PlayEmoteItemParams, EmoteAsset) == 0,
              "PlayEmoteItem takes the asset pointer first");
static_assert(sizeof(PlayEmoteItemParams) == sizeof(void*),
              "PlayEmoteItem params are one pointer-sized slot");

int main() {
    int failures = 0;
    int dummy_asset = 0;

    const auto server_params = MakeServerPlayEmoteItemParams(&dummy_asset, 0.25f);
    if (server_params.EmoteAsset != &dummy_asset) {
        std::cerr << "FAIL: ServerPlayEmoteItem params asset pointer mismatch\n";
        ++failures;
    }
    if (server_params.EmoteRandomNumber != 0.25f) {
        std::cerr << "FAIL: ServerPlayEmoteItem params random number mismatch\n";
        ++failures;
    }

    const auto default_params = MakeServerPlayEmoteItemParams(&dummy_asset);
    if (default_params.EmoteRandomNumber != 0.0f) {
        std::cerr << "FAIL: ServerPlayEmoteItem default random number must be 0\n";
        ++failures;
    }

    const auto local_params = MakePlayEmoteItemParams(&dummy_asset);
    if (local_params.EmoteAsset != &dummy_asset) {
        std::cerr << "FAIL: PlayEmoteItem params asset pointer mismatch\n";
        ++failures;
    }

    if (failures == 0) {
        std::cout << "emote_playback_test: all checks passed\n";
        return 0;
    }
    return 1;
}
