# Exclusivity Audit

Updated: 2027-01-01 (hold cleanup + Ranked Cup rewards/styles)

## Current state

- Athena items kept: **22,009**
- Removed by exclusivity rules: **35**
- Tournament / cup rewards on hold: **0**
- Fortnite.gg export: **19,433** cosmetics + **1,865** bundles = **21,298** ids (`totalOwned` 22,008)
- Release check: all 22,009 entries are officially released; hidden built-in emotes **0**, hidden duplicate aliases **0**, case/same-icon duplicates **0**, blocked-tag items **0**, items on the unreleased `itemIds` list **0**.

## Tournament rewards on hold (recent only)

- 0 items held. The hold list is empty.
- Added to My Locker and Fortnite.gg export on 2027-01-01:
  - `AthenaEmoji:Emoticon_GeoidTuskCup` (Po!, Kung Fu Panda Cup, Dec 11 2026; Fortnite.gg id `25601`)
  - `AthenaSpray:Spray_MollyFNCS` (Competitor Cate, Champion Cate Meowdy FNCS Cup, Dec 11-12 2026; Fortnite.gg id `25453`)
- Full list: `data/competitive_variants.json` -> `tournamentHoldTemplateIds` (empty).
- Enforced by `isExclusivityRemovedTemplate` in `server/exclusivityRules.ts` and `is_tournament_held` in `project-r-backend/src/competitive.rs`.
- 159 items released from hold: 158 older cup/false-hold items restored to My Locker and Fortnite.gg export. `MusicPack_218_FNCSGlobal` (I'm a Winner, released Sep 4 2024 as an FNCS Global reward) was also graduated from `data/fngg_unreleased.json`.
- All 61 FNCS top-placement champion items are now included.
- Kept (not tournament rewards): the 4 Arena Champion III wraps, `SPID_089_ShareTheLove_E`, modern Ranked rewards and the permanent Battle Pass style locks.

## Built-in emotes

- 144 standalone built-in emote IDs stay hidden and blocked from the Dance slot.
- Parent items stay in the locker: 170 of 173 mapped owner items are present (153 outfits, all 11 built-in pickaxes, 4 shoes, Eivor's Shield back bling, and The Child pet carrier). The 3 missing IDs are aliases (`cid_jonesy3l`, `cid_a_309_athena_commando_m_orbitteal_forswitchlod1`, `eid_biomehose`).
- Built-in emotes work in game through their owner item (outfit, pickaxe, back bling, shoes, or pet carrier), not as separate equippable locker emotes.

## Removed by exclusivity rules

- Ghost / Team Foundation emotes: `Emoji_S12_Ego`, `Emoticon_Rivalry2`.
- 29 lower Arena wraps (only `Wrap_489_Comp20C`, `Wrap_521_Comp21F`, `Wrap_Comp22F`, `Wrap_Comp23F` kept).
- 4 lower Share the Love sprays (only `SPID_089_ShareTheLove_E` kept).
- Search for Survivors creator banners (only `InfluencerBanner38` and `OtherBanner59` kept).

## Locked variants

- Modern Ranked base rewards: **59 / 59** with full Bronze -> Unreal style arrays.
- Permanent Battle Pass style locks: `BID_774_AlienTrooper`, `CID_A_110_Athena_Commando_M_AlienTrooper`, `CID_A_201_Athena_Commando_M_TeriyakiFishToon`, `CID_A_429_Athena_Commando_M_Collectable`, `Glider_ID_369_CollectableMale`, `Pickaxe_ID_768_CyberArmorFemale`.
- Cumulative Ranked variants: 26 items keep their full peak-rank arrays.
- Ranked Cup Season 1 prize cosmetics (Jan 2027) use real Fortnite-API channels, all styles owned, Orange Hex active:
  - Cyberspy Siren (`Character_NobleHit`): `Material` `Mat0` base, `Mat1` Pink Hex, `Mat2` Purple Hex, `Mat3` Orange Hex (active).
  - Hex Carver (`Pickaxe_NobleHit`): `Particle` `Stage1` base, `Stage2` Pink Hex, `Stage3` Purple Hex, `Stage4` Orange Hex (active).
  - Target Tracker (`Backpack_NobleHit`): `Particle` `Stage1` base, `Stage2` Pink Hex, `Stage3` Purple Hex, `Stage4` Orange Hex (active); `Material` reactivity `Stage0` On (active), `Stage1` Off.
  - Cosmos Infinity 'Brella (`Glider_BR44_Victory`): `Particle` `Particle1` Infinity 'Brella, `Particle2` Cosmos Infinity 'Brella (active).
- Kept Arena wraps: `Wrap_489_Comp20C`, `Wrap_521_Comp21F`, `Wrap_Comp22F`, `Wrap_Comp23F`.
- Kept Share the Love spray: `SPID_089_ShareTheLove_E`.

## Locker corrections

- Replaced 4 non-official placeholder IDs in the portal vault with released items:
  - `BID_093_Celestial` -> `BID_138_Celestial` (Galactic Disc)
  - `Wrap_253_NeonParty` -> `Wrap_254_NeonBands` (Afterparty)
  - `Shoes_AirJordan1_BlackToe` -> `Shoes_AtlasBrightAttire` (Air Jordan 1 1985 Royal, Item Shop)
  - `Companion_Louis` -> `Companion_ScrollVessel` (Louis, Item Shop)
- Graduated `AthenaItemWrap:Wrap_RankedTrooper` (Vanguard Elite) from the unreleased list: official Fortnite-API source is `Cosmetics.Source.QuestReward`.
- Graduated `AthenaMusicPack:MusicPack_218_FNCSGlobal` (I'm a Winner) from the unreleased list: released Sep 4, 2024 as an FNCS Global tournament/challenge reward.
