# Project R locker audit — release status and Item Shop history

Generated: 2026-12-28

Sources:

- Official cosmetic data: Fortnite-API `GET /v2/cosmetics?language=en&responseFlags=4`
  (the `responseFlags=4` flag adds the Item Shop `shopHistory` array).
- Banner catalog: Fortnite-API `GET /v1/banners`.
- Locker map: Fortnite.gg `GET /api/items.json`.
- Metadata index schema: 13 (`cache/cosmetics/metadata_index.json`).

## Headline numbers

| Group | Count |
|---|---:|
| Known catalog entries | 26,231 |
| Officially released by Fortnite (kept in the locker) | 25,404 |
| Not released / placeholder (excluded from the locker) | 827 |
| Released and hit the Item Shop at least once | 10,678 |
| Released but never in the Item Shop | 9,403 |
| Released, not sold directly (no shop tracking) | 5,323 |

"Not sold directly" covers 2,542 LEGO outfit styles, 1,738 Fall Guys beans and
1,043 banner catalog icons. They are linked to outfits or earned in game, so
Fortnite-API has no `shopHistory` for them. 21 banner tokens are in the Item
Shop history and are counted under "Hit Item Shop".

## By category

| Category | Total | Released | Hit Item Shop | Never in Item Shop | Not sold directly | Unreleased (excluded) |
|---|---:|---:|---:|---:|---:|---:|
| Outfits | 3131 | 2969 | 2236 | 733 | 0 | 162 |
| LEGO | 3074 | 3036 | 99 | 395 | 2542 | 38 |
| Back Blings | 2785 | 2769 | 1839 | 930 | 0 | 16 |
| Pickaxes | 2445 | 2440 | 1612 | 828 | 0 | 5 |
| Emotes | 2235 | 1850 | 1268 | 582 | 0 | 385 |
| Vehicles | 1973 | 1923 | 900 | 1023 | 0 | 50 |
| Fall Guys | 1748 | 1738 | 0 | 0 | 1738 | 10 |
| Sprays | 1286 | 1284 | 84 | 1200 | 0 | 2 |
| Wraps | 1261 | 1252 | 687 | 565 | 0 | 9 |
| Loading Screens | 1178 | 1173 | 123 | 1050 | 0 | 5 |
| Banners | 1146 | 1064 | 21 | 0 | 1043 | 82 |
| Emoticons | 924 | 909 | 45 | 864 | 0 | 15 |
| Jam Tracks | 800 | 800 | 639 | 161 | 0 | 0 |
| Gliders | 773 | 766 | 302 | 464 | 0 | 7 |
| Kicks | 431 | 429 | 413 | 16 | 0 | 2 |
| Instruments | 328 | 322 | 218 | 104 | 0 | 6 |
| Contrails | 281 | 278 | 23 | 255 | 0 | 3 |
| Music Packs | 224 | 218 | 76 | 142 | 0 | 6 |
| Sidekicks | 136 | 116 | 91 | 25 | 0 | 20 |
| Auras | 49 | 48 | 0 | 48 | 0 | 1 |
| Toys | 23 | 20 | 2 | 18 | 0 | 3 |
| **Total** | **26231** | **25404** | **10678** | **9403** | **5323** | **827** |

## What the sweep found and fixed

The old release filter used name/id/description heuristics. 66 items had
official Item Shop history, but the heuristics still hid them. They are now
released and included in the locker and the Fortnite.gg link:

- Outfits: Heavy Elite Legionnaire, Heavy Grunt Wastelander, Cypher, the
  Recruit default styles, the Prime styles and two `Set_01_*` entries.
- Pickaxe: Kim's Cozy Tote.
- Glider: Rey's Speeder.
- Vehicles: 6 "Blank" Maple vehicle parts.
- Music Packs: "Wild" and "The Invasion".
- Banners: 21 banner tokens sold in the Item Shop.

An Item Shop appearance in official Fortnite-API history now counts as proof
of release. It overrides placeholder descriptions ("TBD"), "encrypted" or
"scrapped" wording and default/NPC name filters.

Never-shop released items are Battle Pass, quest, event and exclusive rewards
(for example Solid Snake, Mariposa, Doom and John Wick (Pen & Ink)). They stay
in the locker because Fortnite officially released them.

The four unused Ranker umbrella test variants (`Umbrella_Bronze`,
`Umbrella_Silver`, `Umbrella_Gold`, `Umbrella_Platinum`) stay excluded from the
Fortnite.gg export.

## Fortnite.gg link

The Fortnite.gg export includes every officially released cosmetic
(`isReleased`), including Battle Pass, quest, exclusive and other never-shop
items. It drops placeholder entries: 16 generic "Banner" banners, 18 Recruit
defaults, 14 Prime defaults, 6 "Blank" vehicle parts and 2 `Set_01_*` entries.
It also drops the swept unreleased list in `data/fngg_unreleased.json`
(547 Fortnite.gg ids, 492 catalog item ids, 51 bundle keys). The sweep used:

- Fortnite.gg's unreleased list (`/cosmetics?tag=unreleased`, 526 ids);
- Osirion Fortnite API `/v1/cosmetics/upcoming` (627 ids);
- fnbr.co `/upcoming` (640 entries);
- Fortnite-API.com `/v2/cosmetics` gameplay tags and Item Shop history;
- a Fortnite.gg item page release-date cross-check for every flagged item and
  for 7,094 more exported items without shop or source proof.

Unreleased-list entries that Fortnite.gg shows with a release date or shop
history stay in the link (for example Nanner Buddy, id 9902). The four Ranker
umbrella variants stay excluded.

| Field | Value |
|---|---:|
| Released catalog entries | 25,404 |
| Released and non-placeholder items | 25,348 |
| Swept unreleased items dropped (exportable) | 482 |
| Exported cosmetic items (unique Fortnite.gg ids) | 20,470 |
| Fortnite.gg bundles added | 1,863 |
| Total ids in the link | 22,333 |
| Released non-placeholder items without a Fortnite.gg id | 1,865 |

Dropped swept unreleased items (482): 111 banners, 86 sprays, 68 loading
screens, 47 emojis, 29 wraps, 28 emotes, 16 back blings, 15 pickaxes, 12 car
decals, 11 music packs, 10 boosts, 9 wheels, 8 outfits, 7 gliders, 6 LEGO
styles, 5 LEGO sets, 4 kicks, 4 LEGO props, 2 sidekicks, 2 keytars, 1
contrail and 1 car body. 51 unreleased bundles are dropped too.

Excluded from the link: 827 unreleased entries, 482 swept unreleased items,
the 56 placeholder entries listed above, 51 unreleased bundles and 1,865
items without a Fortnite.gg id. LEGO styles share the Fortnite.gg id of their
base outfit, so they do not add new ids.

Bundles are added from the Fortnite.gg item map keys (keys containing
`bundle`, starting with `pack_` or ending with `pack`, such as
`darkminionbundle`, `pack_ps_blazinwheelspack`, `galaxypack` and
`*leveluppack`). Real cosmetic items that contain "pack" in their key (for
example `character_pinetrimpack`, `pickaxe_surgeraven_pack`,
`backpack_zoneolive_pack`) and LEGO building props (`jbpid_*`) are not treated
as bundles.
