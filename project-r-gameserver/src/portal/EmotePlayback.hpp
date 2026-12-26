#pragma once

#include <cstddef>
#include <cstdint>

namespace ProjectR::UE5 {

// UE expects ProcessEvent parameter buffers to follow the UFunction signature.
//   FortPlayerController::ServerPlayEmoteItem(FortItemDefinition* EmoteAsset, float RandomNumber)
//   FortPawn::PlayEmoteItem(FortItemDefinition* EmoteAsset)
// Passing the emote asset pointer directly as the params buffer (the old bug) makes UE
// read the first bytes of the asset object as the asset pointer, so nothing plays.
struct ServerPlayEmoteItemParams {
    void* EmoteAsset = nullptr;
    float EmoteRandomNumber = 0.0f;
};

struct PlayEmoteItemParams {
    void* EmoteAsset = nullptr;
};

inline ServerPlayEmoteItemParams MakeServerPlayEmoteItemParams(
    void* emote_asset,
    float random_number = 0.0f) noexcept {
    ServerPlayEmoteItemParams params{};
    params.EmoteAsset = emote_asset;
    params.EmoteRandomNumber = random_number;
    return params;
}

inline PlayEmoteItemParams MakePlayEmoteItemParams(void* emote_asset) noexcept {
    PlayEmoteItemParams params{};
    params.EmoteAsset = emote_asset;
    return params;
}

static_assert(offsetof(ServerPlayEmoteItemParams, EmoteAsset) == 0,
              "EmoteAsset must be the first ProcessEvent parameter");
static_assert(offsetof(ServerPlayEmoteItemParams, EmoteRandomNumber) == sizeof(void*),
              "RandomNumber must follow the asset pointer");
static_assert(sizeof(ServerPlayEmoteItemParams) == sizeof(void*) * 2,
              "ServerPlayEmoteItem params are two pointer-sized slots on x64");
static_assert(offsetof(PlayEmoteItemParams, EmoteAsset) == 0,
              "PlayEmoteItem takes the asset pointer first");
static_assert(sizeof(PlayEmoteItemParams) == sizeof(void*),
              "PlayEmoteItem params are one pointer-sized slot on x64");

} // namespace ProjectR::UE5
