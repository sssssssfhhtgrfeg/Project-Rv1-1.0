# Exclusivity Audit

Updated: 2027-01-01 (hold cleanup + Ranked Cup rewards/styles + 159-item release recheck)

## Current state

- Athena items kept: **22,008**
- Removed by exclusivity rules: **35**
- Tournament / cup rewards on hold: **0**
- Fortnite.gg export: **19,432** cosmetics + **1,865** bundles = **21,297** ids (`totalOwned` 22,007)
- Release check: all 22,008 entries are officially released; hidden built-in emotes **0**, hidden duplicate aliases **0**, case/same-icon duplicates **0**, blocked-tag items **0**, items on the unreleased `itemIds` list **0**.

## Tournament rewards on hold (recent only)

- 0 items held. The hold list is empty.
- Added to My Locker and Fortnite.gg export on 2027-01-01:
  - `AthenaEmoji:Emoticon_GeoidTuskCup` (Po!, Kung Fu Panda Cup, Dec 11 2026; Fortnite.gg id `25601`)
  - `AthenaSpray:Spray_MollyFNCS` (Competitor Cate, Champion Cate Meowdy FNCS Cup, Dec 11-12 2026; Fortnite.gg id `25453`)
- Full list: `data/competitive_variants.json` -> `tournamentHoldTemplateIds` (empty).
- Enforced by `isExclusivityRemovedTemplate` in `server/exclusivityRules.ts` and `is_tournament_held` in `project-r-backend/src/competitive.rs`.
- 159-item recheck (removed from the old hold list): checked live Fortnite-API catalog + banners, Fortnite Wiki release dates/obtain sources, and Fortnite.gg release/shop data.
  - **157 confirmed officially released** and present in My Locker, `athena.json` and the Fortnite.gg export.
  - **2 confirmed NOT officially released** and kept blocked in `data/fngg_unreleased.json`:
    - `AthenaMusicPack:MusicPack_218_FNCSGlobal` ("I'm a Winner" Lobby Music): only its Jam Track `SparksSong:SID_Placeholder_332` (Fortnite.gg id `14694`, released Sep 4 2024 from Champions Road Quests) came out. The released Jam Track is included instead.
    - `BannerToken:BRWorldCup2019`: unreleased duplicate. The released World Cup 2019 Banner (`BannerToken:BannerToken_003_2019WorldCup`, Fortnite.gg id `6794`, released Jul 26 2019, gift-only) is already included.
  - `MusicPack_218_FNCSGlobal` removed from `fncsChampionTemplateIds` so competitive forcing cannot bypass the unreleased filter.
  - `Bouncin' Back` (`MusicPack_213_FNCSMajor3`) confirmed officially released: Fortnite.gg item `12767` shows 41 shop occurrences (last seen Sep 9 2026); initial release Jun 22 2024.
- 60 released FNCS top-placement champion items are included. `MusicPack_218_FNCSGlobal` is not released as a Lobby Music and stays blocked.
- Kept (not tournament rewards): the 4 Arena Champion III wraps, `SPID_089_ShareTheLove_E`, modern Ranked rewards and the permanent Battle Pass style locks.

## Built-in emotes

- 144 standalone built-in emote IDs stay hidden and blocked from the Dance slot.
- Parent items stay in the locker: 170 of 173 mapped owner items are present (153 outfits, all 11 built-in pickaxes, 4 shoes, Eivor's Shield back bling, and The Child pet carrier). The 3 missing IDs are aliases (`cid_jonesy3l`, `cid_a_309_athena_commando_m_orbitteal_forswitchlod1`, `eid_biomehose`).
- Built-in emotes work in game through their owner item (outfit, pickaxe, back bling, shoes, or pet carrier), not as separate equippable locker emotes.
- The 140 released built-in emotes are added back to the Fortnite.gg export and dev-site locker link. The 4 unreleased built-in emotes (`EID_FoundKelpHelm`, `EID_GardenTidyFUr`, `EID_MuffinLadle_Gas`, `EID_SheerWill`) stay blocked in `data/fngg_unreleased.json` and are excluded.

## Removed by exclusivity rules

- Ghost / Team Foundation emotes: `Emoji_S12_Ego`, `Emoticon_Rivalry2`.
- 29 lower Arena wraps (only `Wrap_489_Comp20C`, `Wrap_521_Comp21F`, `Wrap_Comp22F`, `Wrap_Comp23F` kept).
- 4 lower Share the Love sprays (only `SPID_089_ShareTheLove_E` kept).
- Search for Survivors creator banners (only `InfluencerBanner38` and `OtherBanner59` kept).

## Locked variants

- Chapter 2 Season 2 golden edit styles: Brutus, TNTina, Meowscles, Skye, Midas, Agent Peely (and their matching back blings) keep every stage with the golden/peak stage active (TNTina Stage7; the others Stage4). Removed the old Shadow-only Stage3 locks and the malformed `Progressive.Stage4` tag on Agent Peely and 8-Ball.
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

- Golden Locker tab now reads the actual `athena` profile (My Locker) instead of all metadata: Total Unlocked **21,964**; OG & Exclusives **470**; Rare Banners **350** of **846** total icons; Battle Pass **10,505**; Promo / Hardware **113**; Unreleased / In-Files **1,291**. Style counts now come from the profile variants, so golden agents show **4/4** (TNTina **7/7**).
- Replaced 4 non-official placeholder IDs in the portal vault with released items:
  - `BID_093_Celestial` -> `BID_138_Celestial` (Galactic Disc)
  - `Wrap_253_NeonParty` -> `Wrap_254_NeonBands` (Afterparty)
  - `Shoes_AirJordan1_BlackToe` -> `Shoes_AtlasBrightAttire` (Air Jordan 1 1985 Royal, Item Shop)
  - `Companion_Louis` -> `Companion_ScrollVessel` (Louis, Item Shop)
- Graduated `AthenaItemWrap:Wrap_RankedTrooper` (Vanguard Elite) from the unreleased list: official Fortnite-API source is `Cosmetics.Source.QuestReward`.
- Returned `AthenaMusicPack:MusicPack_218_FNCSGlobal` and `BannerToken:BRWorldCup2019` to `data/fngg_unreleased.json` after the 159-item recheck. The released items `SparksSong:SID_Placeholder_332` (I'm a Winner Jam Track) and `BannerToken:BannerToken_003_2019WorldCup` (World Cup 2019 Banner) remain included.
