# Exclusivity Audit

Updated: 2027-01-01 (tournament hold)

## Current state

- Athena items kept: **21,942**
- Removed by exclusivity rules: **35**
- Tournament / cup rewards on hold: **161**
- Fortnite.gg export: **19,413** cosmetics + **1,865** bundles = **21,278** ids (`totalOwned` 21,941)
- Release check: 21,128 items matched the official Fortnite-API cosmetics catalog, 811 banner tokens + 3 profile utility entries. Blocked-tag items: **0**. Items still on the unreleased `itemIds` list: **0**.

## Tournament rewards on hold (do not add until user says)

Held items have no Item Shop history, quest proof, or Battle Pass proof. They come from FNCS, cup/tournament drops and tournament event rewards.

- 161 items: 78 sprays, 40 emoticons, 17 banners, 14 loading screens, 9 back blings, 2 music packs, 1 wrap (`Wrap_325_Valentine2021`).
- Full list: `data/competitive_variants.json` -> `tournamentHoldTemplateIds`.
- Enforced by `isExclusivityRemovedTemplate` in `server/exclusivityRules.ts` and `is_tournament_held` in `project-r-backend/src/competitive.rs`.
- 14 of the 61 FNCS top-placement list are held. The other 47 stay because they are Item Shop or quest rewards.
- Kept (not tournament rewards): the 4 Arena Champion III wraps, `SPID_089_ShareTheLove_E`, modern Ranked rewards and the permanent Battle Pass style locks.

## Removed by exclusivity rules

- Ghost / Team Foundation emotes: `Emoji_S12_Ego`, `Emoticon_Rivalry2`.
- 29 lower Arena wraps (only `Wrap_489_Comp20C`, `Wrap_521_Comp21F`, `Wrap_Comp22F`, `Wrap_Comp23F` kept).
- 4 lower Share the Love sprays (only `SPID_089_ShareTheLove_E` kept).
- Search for Survivors creator banners (only `InfluencerBanner38` and `OtherBanner59` kept).

## Locked variants

- Modern Ranked base rewards: **59 / 59** with full Bronze -> Unreal style arrays.
- Permanent Battle Pass style locks: `BID_774_AlienTrooper`, `CID_A_110_Athena_Commando_M_AlienTrooper`, `CID_A_201_Athena_Commando_M_TeriyakiFishToon`, `CID_A_429_Athena_Commando_M_Collectable`, `Glider_ID_369_CollectableMale`, `Pickaxe_ID_768_CyberArmorFemale`.
- Cumulative Ranked variants: 22 items keep their full peak-rank arrays.
- Kept Arena wraps: `Wrap_489_Comp20C`, `Wrap_521_Comp21F`, `Wrap_Comp22F`, `Wrap_Comp23F`.
- Kept Share the Love spray: `SPID_089_ShareTheLove_E`.

## Locker corrections

- Replaced 4 non-official placeholder IDs in the portal vault with released items:
  - `BID_093_Celestial` -> `BID_138_Celestial` (Galactic Disc)
  - `Wrap_253_NeonParty` -> `Wrap_254_NeonBands` (Afterparty)
  - `Shoes_AirJordan1_BlackToe` -> `Shoes_AtlasBrightAttire` (Air Jordan 1 1985 Royal, Item Shop)
  - `Companion_Louis` -> `Companion_ScrollVessel` (Louis, Item Shop)
- Graduated `AthenaItemWrap:Wrap_RankedTrooper` (Vanguard Elite) from the unreleased list: official Fortnite-API source is `Cosmetics.Source.QuestReward`.
