//! Official Fortnite banner catalog (icons and colors).
//!
//! Source: fortnite-api.com v1/banners and v1/banners/colors (fetched 2027-01-01).
//! Used to grant every released banner to the athena profile and to validate
//! SetBattleRoyaleBanner / SetCosmeticLockerBanner requests.

use std::collections::HashMap;
use std::sync::OnceLock;

pub const DEFAULT_BANNER_ICON: &str = "StandardBanner1";
pub const DEFAULT_BANNER_COLOR: &str = "DefaultColor1";

pub const BANNER_ICON_IDS: &[&str] = &[
    "AchievementGoGnome", "AchievementGuardianAngel", "AchievementLootLegend", "AchievementPlaysWellWithOthers",
    "AchievementTalentedBuilder", "AchievementUnspeakableHorrors", "AchievementWorldExplorer", "BannerCupA",
    "BannerCupB", "BannerCupC", "BannerCupD", "BannerCupE",
    "BannerCupF", "Banner_Akita", "Banner_AlpacaLean", "Banner_AnvilAlarm",
    "Banner_AquaPeony", "Banner_AshenMagus", "Banner_BallerLeag", "Banner_BallerLeag2",
    "Banner_BandSoda", "Banner_BentBaton", "Banner_BerryFlight", "Banner_BirthMitten",
    "Banner_BitterDolly", "Banner_BlockStack", "Banner_BriskImp", "Banner_BriskReign",
    "Banner_BrokenGravel", "Banner_Buffcat", "Banner_BurgleBoss", "Banner_BurrBaby",
    "Banner_BurrowHefty", "Banner_CaninePack", "Banner_CanyonVale", "Banner_CanyonVale2",
    "Banner_CarbideWeld", "banner_ChefTartar", "Banner_ChromaBlast", "Banner_ClaimReflect",
    "Banner_ClumsyChew", "Banner_CoolSlice", "Banner_CopperMoggy", "Banner_CozyMechanic",
    "Banner_CreamSkull", "Banner_CrescentNail", "Banner_DairyString", "Banner_DerangedMile",
    "Banner_DiaryFlash", "banner_discobutler", "Banner_DoveSlide", "Banner_DragonPry",
    "Banner_DroneGravy", "Banner_DustyWing", "banner_ediblecable", "Banner_EggBawk",
    "Banner_ElixirFret", "Banner_EnsureHall", "Banner_FillBandit", "Banner_FinFlake",
    "Banner_FloralMane", "Banner_FlourCut", "Banner_FondCuddles", "Banner_FoundKelp",
    "Banner_FruitFire", "Banner_FunkyFeather", "Banner_GardenTidy", "Banner_GeminiLink",
    "Banner_GeminiLink2", "Banner_GraffitiTon", "Banner_GrimeHold", "Banner_GrimHound",
    "Banner_HangSpec", "Banner_HardReset", "Banner_HavenDale", "Banner_HermitFlop",
    "Banner_HeroicTale", "Banner_HiHat", "Banner_HomeRange", "Banner_HydroDrift",
    "Banner_IcicleCane", "Banner_JuniperBurlap", "Banner_Juno", "Banner_Juno2",
    "Banner_Juno3", "Banner_Juno4", "Banner_Juno5", "Banner_KartRocket",
    "Banner_LavaRex", "Banner_LazyLizz", "Banner_LemonWrath", "Banner_LethalPoison",
    "Banner_ListDizzy", "Banner_LivelySugar", "Banner_LoanFloat", "Banner_LoanFloat2",
    "Banner_LocalTalent", "Banner_ManicCarnival", "Banner_MarineCarve", "Banner_MarkedBullet",
    "Banner_MasakoReign", "Banner_MincePounce", "Banner_MistRaven", "Banner_MobileRanked2",
    "Banner_MorningSoak", "Banner_MummyPast", "Banner_MuzzleSwish", "Banner_NibbleMoss",
    "Banner_NobleCrusher", "Banner_OXR", "Banner_OXR2", "Banner_PebbleScout",
    "Banner_PhoenixKick", "Banner_PineTrim", "Banner_PinkySight", "Banner_PiratePeak",
    "Banner_PixieParts", "Banner_PolarBlind", "Banner_PolarityWinn", "Banner_PrawnTwine",
    "Banner_PrawnTwine2", "Banner_PromDutch", "Banner_PurrSnap", "Banner_QuarterClasp",
    "Banner_RadioPaca", "Banner_RaspberryPaw", "Banner_RipeQuiver", "Banner_RoseBruin",
    "Banner_RoseChuckle", "Banner_RowLiasion", "Banner_RustedBlade", "Banner_S15MusicPass",
    "Banner_S36_Ranked1", "Banner_S36_Ranked2", "Banner_S37Juno", "Banner_S37Juno2",
    "Banner_S37Juno3", "Banner_S37Juno4", "Banner_S37Juno5", "Banner_S37_Ranked",
    "Banner_S37_Ranked2", "Banner_S38Ranked", "Banner_S38Ranked2", "Banner_S39MobileRanked",
    "Banner_S39MusicPass", "Banner_S39_Ranked", "Banner_S39_Ranked2", "Banner_S40_RankedBR",
    "Banner_S40_RankedReload", "Banner_S41_RankedBR", "Banner_S41_Reload", "Banner_S42Quest",
    "Banner_S42_FNM", "Banner_S42_FNM2", "Banner_S42_RankedBR", "Banner_S42_Reload",
    "Banner_S43_RankedBR", "Banner_S44Reload", "Banner_S44_JunoPass", "Banner_S44_RankedBR",
    "Banner_S9DryErase", "Banner_S9Festival", "Banner_SaltyBrim", "Banner_SandyInland",
    "Banner_SatireCane", "Banner_ScollVessell", "Banner_ScoopPluck", "Banner_ScrapPaws",
    "banner_sesamewarp", "Banner_ShadowLap", "Banner_SheerWill", "Banner_ShimPilon",
    "Banner_ShinyStear", "Banner_ShirtTilapia", "Banner_SilentNovel", "Banner_Sitplant",
    "Banner_SlickIntel", "Banner_SlickSwish", "Banner_SoloSnooze", "Banner_SpacePlunge",
    "Banner_SpatialTravel", "Banner_SpendPlume", "Banner_SpicyElbow", "Banner_SpicyElbow2",
    "Banner_SplitSundae", "Banner_SproutKeep", "Banner_SquibblySquid", "Banner_SquidGlisten",
    "Banner_SteedShimmer", "Banner_StrideMice", "Banner_STW", "Banner_SummerRoadTrip2025",
    "Banner_SurgeRaven", "Banner_SwoopClasp", "Banner_SynthContact", "Banner_TacticalRecon",
    "Banner_TallChore", "Banner_TalonPane", "banner_tapitime", "Banner_TeaPup",
    "Banner_TerrierCure", "Banner_TheSeven", "Banner_TimberStake", "Banner_TinkerHale",
    "Banner_TrackWaver", "Banner_VileSting", "Banner_ViperBucket", "Banner_WartyBark",
    "Banner_WealthLamb", "Banner_WeldFlush", "Banner_WhineDummeez", "Banner_WideSnore",
    "Banner_WiryPerk", "Banner_WittyStork", "Banner_YouKata", "Banner_ZenCrash",
    "BR14DaysRibbon", "BR14DaysSnowGlobe", "BRCompletionCupidDark", "BRCompletionIceQueen",
    "BRFestivus", "BRS1080sLlama", "BRS10Astronaut", "BRS10BarbequeLarry",
    "BRS10BlackMonday", "BRS10BlackMondayTeaser", "BRS10BoomBox", "BRS10BriteBomber",
    "BRS10DoublePump", "BRS10DragonEgg", "BRS10Grid", "BRS10KevinCube",
    "BRS10Level100", "BRS10MedievalKnight", "BRS10Rift", "BRS10Shades",
    "BRS10TechOpsBlue", "BRS10WesternHats", "BRS11Bolts", "BRS11DiamondShapes",
    "BRS11EightBall", "BRS11Fish", "BRS11FishHook", "BRS11Flake",
    "BRS11Llama", "BRS11PawMark", "BRS11Shark", "BRS11Sigil",
    "BRS11Smiley", "BRS11SockMonkey", "BRS11ToadStool", "BRS11ToxicMask",
    "BRS11TreeSymbol", "BRS11Turtle", "BRS11WaterWaves", "BRS11XmasSweaterB",
    "BRS11_Love", "BRS11_Prestige1", "BRS11_Prestige2", "BRS11_Prestige3",
    "BRS11_Prestige4", "BRS11_Prestige5", "BRS11_War", "BRS12_BananaAgent",
    "BRS12_BrazilDrum", "BRS12_BrazilToucan", "BRS12_Cowboy", "BRS12_CycloneA",
    "BRS12_Donut", "BRS12_Grenade", "BRS12_Kitty", "BRS12_Midas",
    "BRS12_Prestige1", "BRS12_Prestige2", "BRS12_Prestige3", "BRS12_Prestige4",
    "BRS12_Prestige5", "BRS12_Roses", "BRS12_Skull", "BRS12_WingedCritter",
    "BRS13_BlackKnight", "BRS13_MechanicalEngineer", "BRS13_OceanRider", "BRS13_ProfessorPup",
    "BRS13_Racer-Zero", "BRS13_Sandcastle", "BRS13_SpaceWanderer", "BRS13_TacticalScuba",
    "BRS13_Yonezu", "BRS14_Clover", "BRS14_HighTowerDate", "BRS14_HighTowerGrape",
    "BRS14_HighTowerHoneyDew", "BRS14_HighTowerMango", "BRS14_HighTowerRadish", "BRS14_HighTowerSquash",
    "BRS14_HighTowerTapas", "BRS14_HighTowerTomato", "BRS14_HighTowerWasabi", "BRS14_Infinity",
    "BRS14_Kettlebell", "BRS14_Pedestal", "BRS14_PSPlusPack11", "BRS14_Scooter",
    "BRS15_AncientGladiator", "BRS15_CosmosA", "BRS15_CosmosB", "BRS15_CosmosC",
    "BRS15_FlapjackWrangler", "BRS15_FutureSamurai", "BRS15_Lexa", "BRS15_Nightmare",
    "BRS15_PSPlusPack2021", "BRS15_Shapeshifter", "BRS15_SpaceFighter", "BRS15_Valentines2021",
    "BRS15_Valentines2021_3", "BRS16_AgentJonesy", "BRS16_Alt_1", "BRS16_Alt_2",
    "BRS16_BasketballHoop_2021", "BRS16_Basketball_2021_G89SL", "BRS16_Bicycle", "BRS16_ChickenWarrior",
    "BRS16_CubeNinja", "BRS16_DinoHunter", "BRS16_Obsidian", "BRS16_Sentinel",
    "BRS16_Temple", "BRS17_AlienTrooper", "BRS17_Alt_1", "BRS17_Alt_2",
    "BRS17_Alt_3", "BRS17_Antique", "BRS17_Believer", "BRS17_BelieverPlanet",
    "BRS17_CosmicSummer", "BRS17_Emperor", "BRS17_Faux", "BRS17_Innovator",
    "BRS17_Invader", "BRS17_Island", "BRS17_Island2", "BRS17_ReferAFriendTaxi",
    "BRS17_RiftTour", "BRS17_RuckusFace", "BRS17_RuckusRun", "BRS17_Summer2021",
    "BRS18_CerealBox", "BRS18_Clash", "BRS18_ConsoleCup", "BRS18_CubeQueen",
    "BRS18_DarkTrio", "BRS18_Division", "BRS18_Fortnitemares2021", "BRS18_GhostHunter",
    "BRS18_HeadBand", "BRS18_Kiwi", "BRS18_PunkKoi", "BRS18_RLSS_Egg_QK1B3",
    "BRS18_ScienceDungeonSTW", "BRS18_SpaceChimp", "BRS18_SubsFortnitemares2021", "BRS18_TeriyakiFishToon",
    "BRS19_BlizzardBomber", "BRS19_BuffLlama", "BRS19_ExoSuitFlower", "BRS19_ExoSuitPattern",
    "BRS19_FlowerSkeleton", "BRS19_GuavaEvent", "BRS19_Gumball", "BRS19_IslandNomad",
    "BRS19_LoneWolf", "BRS19_Motorcyclist", "BRS19_Parallel", "BRS19_ParallelSymbol",
    "BRS19_ShowdownPanda", "BRS19_ShowdownReaper", "BRS19_ShowdownTomato", "BRS19_SubsWinterFest2021",
    "BRS19_Turtleneck", "BRS19_WinterFest2021", "BRS19_WinterFestCreative2022", "BRS19_WinterFestGingerbread",
    "BRS20_Armadillo_Heartache", "BRS20_Binary", "BRS20_CadetCat", "BRS20_CadetShirt",
    "BRS20_CubeKing", "BRS20_CyberArmor", "BRS20_JourneyMentor", "BRS20_KnightCat",
    "BRS20_Lyrical", "BRS20_Mystic", "BRS20_NeonCatSpeed", "BRS20_Noble",
    "BRS20_OrderGuard", "BRS20_Sienna", "BRS21_BlueJay", "BRS21_Canary",
    "BRS21_Collectable", "BRS21_DarkStorm", "BRS21_Fuchsia", "BRS21_Lancelot",
    "BRS21_LancelotTower", "BRS21_PinkWidow", "BRS21_Realm", "BRS21_ReferFriend",
    "BRS21_StaminaEmblem", "BRS22_BadBear", "BRS22_Bites", "BRS22_Candor",
    "BRS22_ChillCat_Extra", "BRS22_ChillCat_Face", "BRS22_DiscordQuest", "BRS22_Fortnitemares_2022",
    "BRS22_Meteorwomen", "BRS22_PinkSpike", "BRS22_RoseDust", "BRS22_Showdown_Co",
    "BRS22_Showdown_Mae", "BRS22_Showdown_Pi", "BRS22_Showdown_Zet", "BRS22_TheHerald",
    "BRS23_Apprentice", "BRS23_Chainmail", "BRS23_Citadel", "BRS23_FNCS_Drops",
    "BRS23_MagicMeadow", "BRS23_MostWanted", "BRS23_Project_Maze_Aa", "BRS23_Project_Maze_Ax",
    "BRS23_Project_Maze_Ig", "BRS23_Project_Maze_Qu", "BRS23_Project_Maze_Yr", "BRS23_RedPepper",
    "BRS23_ReferFriend", "BRS23_SharpFang", "BRS23_SnowSoldierFashion", "BRS23_SunBurst",
    "BRS23_Sunlit", "BRS24_ClearRadius", "BRS24_CreativeQuest", "BRS24_Dazzle",
    "BRS24_Ebony", "BRS24_Inferno", "BRS24_LocalZilla_NarrativeQuest", "BRS24_Nebula",
    "BRS24_NitroFlow", "BRS24_Ranked1", "BRS24_Ranked2", "BRS24_SpringFling_2023",
    "BRS24_StWHordeMode_MVP_Lvl1", "BRS24_StWHordeMode_MVP_Lvl2", "BRS24_StWHordeMode_MVP_Lvl3", "BRS24_StWHordeMode_MVP_MapBonus",
    "BRS24_TigerRootQuest", "BRS24_VitalPsych", "BRS25_AgentSherbert", "BRS25_BuffCatCruise",
    "BRS25_CinderMax", "BRS25_CrispRover", "BRS25_EventEmblem", "BRS25_FortniteStories_Slap",
    "BRS25_FortniteStories_Slurp", "BRS25_LoudPhoenix", "BRS25_Maze2", "BRS25_RippedHarvester",
    "BRS25_SilentTempo", "BRS25_ZirconSweep", "BRS26_BrawnyBass", "BRS26_Fortnitemares_Quest",
    "BRS26_IndieBucket", "BRS26_IWD", "BRS26_LazarusLens", "BRS26_MusketSlinger",
    "BRS26_PizzaParty", "BRS26_ReferAFriend", "BRS26_ScorpionZero", "BRS26_SmartHyena",
    "BRS27_RebelClaw", "BRS27_SnowKnight_Helm1", "BRS27_SnowKnight_Helm2", "BRS27_SnowKnight_Helm3",
    "BRS27_SnowKnight_Helm4", "BRS27_SnowKnight_Helm5", "BRS28_AbstractMirror", "BRS28_BengalBasher",
    "BRS28_CeremonialGuard", "BRS28_DiamondHeart", "BRS28_Engagement", "BRS28_MadameMoth",
    "BRS28_Ranked", "BRS28_Tactic_Banana", "BRS28_Tactic_Comet", "BRS28_Tactic_Explosion",
    "BRS28_Tactic_Grenade", "BRS28_Tactic_Heart", "BRS28_Tactic_Helmet", "BRS28_Tactic_Llama",
    "BRS28_Tactic_Rocket", "BRS28_Tactic_Swirl", "BRS28_Tactic_Tank", "BRS28_UndergroundRebel",
    "BRS28_VoidRedemption", "BRS28_ZebraScramble", "BRS29_DarkStance", "BRS29_DoubleDuty",
    "BRS29_GateHound", "BRS29_Iceberg_A", "BRS29_Iceberg_E", "BRS29_Iceberg_F",
    "BRS29_Iceberg_W", "BRS29_LiftingAura", "BRS29_PlantStand", "BRS29_Ranked",
    "BRS29_ReptilianOcean", "BRS29_RetroWheels", "BRS29_SelenaCobra", "BRS29_SparksDetective",
    "BRS29_StunningMountatin", "BRS29_STW_MoonRock", "BRS29_STW_Volcano", "BRS29_TideKing",
    "BRS30_Beanstalk", "BRS30_MegaToof", "BRS30_PrairieSkip", "BRS30_QuickBurst",
    "BRS30_RadiumFox", "BRS30_Ranked", "BRS30_RoundThumb", "BRS30_ShiverFlame",
    "BRS30_SparksRampIt", "BRS30_SparksS4Quest", "BRS30_SparksStainless", "BRS30_SparksStainlessM",
    "BRS30_SpeedyPeas", "BRS30_SpringBreak", "BRS30_StrategicSpur", "BRS31_AnglePatch",
    "BRS31_BurntBagel", "BRS31_CattleJar_Community", "BRS31_FreeDive_Community", "BRS31_GourdRiddance",
    "BRS31_HerbHutch", "BRS31_MoosePorch", "BRS31_PillowMill", "BRS31_PiperShelf",
    "BRS31_Ranked", "BRS31_SnapFreeze", "BRS31_SoilBlend", "BRS31_SparkElegantLily",
    "BRS31_SparkFP", "BRS31_SparkQuest", "BRS31_TroutWrist", "BRS32_BoomShot",
    "BRS32_DenimEquip", "BRS32_GoldCat", "BRS32_MissusMind", "BRS32_Ranked",
    "BRS32_Ranked2", "BRS32_StageCue", "BRS33_BlondeJaw", "BRS33_CubicVice",
    "BRS33_FigmentEthicalNoggin", "BRS33_FigmentRushRustle", "BRS33_FigmentStormAviator", "BRS33_Helmut",
    "BRS33_IronLilac", "BRS33_MedievalSheath", "BRS33_MistMylar", "BRS33_OysterKnock",
    "BRS33_PolishedJade", "BRS33_RoseDepth", "BRS33_SacredCuddle", "BRS33_Skull",
    "BRS33_SliceVine", "BRS33_SparkChop", "BRS33_Sprout", "BRS33_StormChasers",
    "BRS33_StormKing", "BRS34_AuraCop", "BRS34_AuraCopQuest", "BRS34_BronzeHat",
    "BRS34_BronzeHat2", "BRS34_CasinoReaper", "BRS34_CoreStreet", "BRS34_DimeBlanket",
    "BRS34_InflatoDodo", "BRS34_MediCrow", "BRS34_Ranked", "BRS34_Ranked2",
    "BRS34_RoyalAngst", "BRS34_SherWolf", "BRS34_SparksS8", "BRS34_SprocketPoppy",
    "BRS34_SprocketPoppy2", "BRS34_TealMink", "BRS34_TrafficHat", "BRS34_WartyBrine",
    "BRS35_ClawPad", "BRS35_HydraTrumpet", "BRS35_MarkerDeer", "BRS35_MuffinLadle",
    "BRS35_PlatypusBranch", "BRS35_Ranked1", "BRS35_Ranked2", "BRS7Overtime",
    "BRS8AshtonBoardwalk", "BRS8AshtonChicago", "BRS8Coconuts", "BRS8Compass",
    "BRS8CompletionDragonNinja", "BRS8CompletionPirate", "BRS8CompletionShiny", "BRS8CrystalLlama",
    "BRS8CumulativeLS10", "BRS8CumulativeLS2", "BRS8CumulativeLS4", "BRS8CumulativeLS6",
    "BRS8CumulativeLS8", "BRS8CumulativeSeason8", "BRS8FireSymbol", "BRS8Foxhead",
    "BRS8Jellyfish", "BRS8JollyRoger", "BRS8Level100", "BRS8Pineapple",
    "BRS8Roach", "BRS8TigerStripes", "BRS8TreasureChest", "BRS8WhaleTail",
    "BRS8Ziggurat", "BRS914DaysGrillin", "BRS914DaysRubberDucky", "BRS9Bacon",
    "BRS9Blast", "BRS9Bone", "BRS9Cattus", "BRS9Chair",
    "BRS9Completion", "BRS9CompletionBattleSuit", "BRS9CompletionBountyHunter", "BRS9CompletionRooster",
    "BRS9CompletionStrawberry", "BRS9Cone", "BRS9Doggus", "BRS9Lvl100",
    "BRS9Paintbrush", "BRS9Plane", "BRS9Roar", "BRS9Spade",
    "BRS9Target", "BRS9Violin", "BRS9WorldCup2019", "BRS9X",
    "BRSeason01", "BRSeason02Bowling", "BRSeason02Bush", "BRSeason02Cake",
    "BRSeason02CatSoldier", "BRSeason02Crosshair", "BRSeason02Dragon", "BRSeason02GasMask",
    "BRSeason02IceCream", "BRSeason02LionHerald", "BRSeason02Log", "BRSeason02MonsterTruck",
    "BRSeason02Planet", "BRSeason02Salt", "BRSeason02Sawhorse", "BRSeason02Shark",
    "BRSeason02Tank", "BRSeason02Vulture", "BRSeason03Bee", "BRSeason03Chick",
    "BRSeason03Chicken", "BRSeason03Crab", "BRSeason03CrescentMoon", "BRSeason03DeadFish",
    "BRSeason03DinosaurSkull", "BRSeason03DogCollar", "BRSeason03Donut", "BRSeason03Eagle",
    "BRSeason03Egg", "BRSeason03Falcon", "BRSeason03Flail", "BRSeason03HappyCloud",
    "BRSeason03Lantern", "BRSeason03Lightning", "BRSeason03Paw", "BRSeason03Shark",
    "BRSeason03ShootingStar", "BRSeason03Snake", "BRSeason03Sun", "BRSeason03TeddyBear",
    "BRSeason03TopHat", "BRSeason03Whale", "BRSeason03Wing", "BRSeason03Wolf",
    "BRSeason03Worm", "BRSeason04Blitz", "BRSeason04Bow", "BRSeason04Chains",
    "BRSeason04DogBowl", "BRSeason04Duck", "BRSeason04Fence", "BRSeason04FilmCamera",
    "BRSeason04Fish", "BRSeason04Goo", "BRSeason04HeroEmblem", "BRSeason04Only90sKids",
    "BRSeason04Pencil", "BRSeason04SeaSerpent", "BRSeason04SprayCan", "BRSeason04Teef",
    "BRSeason04VillainEmblem", "BRSeason05Balloon", "BRSeason05Barrel", "BRSeason05Binoculars",
    "BRSeason05Cobra", "BRSeason05Crown", "BRSeason05Dinosaur", "BRSeason05Dolphin",
    "BRSeason05FlowyHat", "BRSeason05Glyph", "BRSeason05Golf", "BRSeason05IceCreamTruck",
    "BRSeason05Kitsune", "BRSeason05Palms", "BRSeason05RacingCheckers", "BRSeason05Ribbon",
    "BRSeason05ScubaGear", "BRSeason05ShoppingCart", "BRSeason05SpiderBadass", "BRSeason05TicTacToe",
    "BRSeason05VikingShip", "BRSeason06Bat", "BRSeason06Campfire", "BRSeason06CarbonFiber",
    "BRSeason06CowboyHat", "BRSeason06DiagonalStripes", "BRSeason06Dice", "BRSeason06FloatingIsland",
    "BRSeason06Gravestone", "BRSeason06HandHorns", "BRSeason06HouseFly", "BRSeason06LlamaDJ",
    "BRSeason06Phantom", "BRSeason06PickaxeBR", "BRSeason06PolkaDots", "BRSeason06Rift",
    "BRSeason06RobotShoulderLogo", "BRSeason06SeasonLevel100", "BRSeason06SkullTrooper", "BRSeason06Tattered",
    "BRSeason06Werewolf", "BRSeason06ZigZag", "BRSeason07CompletionArcticSniper", "BRSeason07CompletionIceKing",
    "BRSeason07CompletionNeonCat", "BRSeason07CompletionSeason7", "BRSeason07CompletionSgtWinter", "BRSeason07CumulativeLS10",
    "BRSeason07CumulativeLS2", "BRSeason07CumulativeLS4", "BRSeason07CumulativeLS6", "BRSeason07CumulativeLS8",
    "BRSeason07IceNinjaStar", "BRSeason07InfinityBlade", "BRSeason07Meat", "BRSeason07MerryFace",
    "BRSeason07Octopus", "BRSeason07Plane", "BRSeason07SeasonLevel100", "BRSeason07Shackle",
    "BRSeason07Sun", "BRSeason07Tartan", "BRSeason07Trash", "BRSeason07Wreath",
    "BRSkirmishBushBandits", "BRSkirmishDustyDogs", "BRSkirmishFortKnights", "BRSkirmishLuckyLlamas",
    "BRSkirmishRiftRaiders", "BRWorldCup2019", "EnduranceWave30Theater01", "EnduranceWave30Theater02",
    "EnduranceWave30Theater03", "EnduranceWave30Theater04", "FounderTier1Banner1", "FounderTier1Banner2",
    "FounderTier1Banner3", "FounderTier1Banner4", "FounderTier2Banner1", "FounderTier2Banner2",
    "FounderTier2Banner3", "FounderTier2Banner4", "FounderTier2Banner5", "FounderTier2Banner6",
    "FounderTier3Banner1", "FounderTier3Banner2", "FounderTier3Banner3", "FounderTier3Banner4",
    "FounderTier3Banner5", "FounderTier4Banner1", "FounderTier4Banner2", "FounderTier4Banner3",
    "FounderTier4Banner4", "FounderTier4Banner5", "FounderTier5Banner1", "FounderTier5Banner2",
    "FounderTier5Banner3", "FounderTier5Banner4", "FounderTier5Banner5", "GalileoA",
    "GalileoB", "GalileoC", "GalileoD", "HordeBanner2018CannyValley",
    "HordeBanner2018Plankerton", "HordeBanner2018Stonewood", "HordeBanner2018TwinePeaks", "InfluencerBanner1",
    "InfluencerBanner10", "InfluencerBanner11", "InfluencerBanner12", "InfluencerBanner13",
    "InfluencerBanner14", "InfluencerBanner15", "InfluencerBanner16", "InfluencerBanner17",
    "InfluencerBanner18", "InfluencerBanner19", "InfluencerBanner2", "InfluencerBanner20",
    "InfluencerBanner21", "InfluencerBanner22", "InfluencerBanner23", "InfluencerBanner24",
    "InfluencerBanner25", "InfluencerBanner26", "InfluencerBanner27", "InfluencerBanner28",
    "InfluencerBanner29", "InfluencerBanner3", "InfluencerBanner30", "InfluencerBanner31",
    "InfluencerBanner32", "InfluencerBanner33", "InfluencerBanner34", "InfluencerBanner35",
    "InfluencerBanner36", "InfluencerBanner37", "InfluencerBanner38", "InfluencerBanner39",
    "InfluencerBanner4", "InfluencerBanner40", "InfluencerBanner41", "InfluencerBanner42",
    "InfluencerBanner43", "InfluencerBanner44", "InfluencerBanner45", "InfluencerBanner46",
    "InfluencerBanner47", "InfluencerBanner48", "InfluencerBanner49", "InfluencerBanner5",
    "InfluencerBanner50", "InfluencerBanner51", "InfluencerBanner52", "InfluencerBanner53",
    "InfluencerBanner54", "InfluencerBanner55", "InfluencerBanner56", "InfluencerBanner57",
    "InfluencerBanner58", "InfluencerBanner6", "InfluencerBanner7", "InfluencerBanner8",
    "InfluencerBanner9", "MaydayIconHard", "MaydayIconNormal", "NewsletterBanner",
    "OT10Banner", "OT11Banner", "OT1Banner", "OT2Banner",
    "OT3Banner", "OT4Banner", "OT5Banner", "OT6Banner",
    "OT7Banner", "OT8Banner", "OT9Banner", "OtherBanner1",
    "OtherBanner10", "OtherBanner11", "OtherBanner12", "OtherBanner13",
    "OtherBanner14", "OtherBanner15", "OtherBanner16", "OtherBanner17",
    "OtherBanner18", "OtherBanner19", "OtherBanner2", "OtherBanner20",
    "OtherBanner21", "OtherBanner22", "OtherBanner23", "OtherBanner24",
    "OtherBanner25", "OtherBanner26", "OtherBanner27", "OtherBanner29",
    "OtherBanner3", "OtherBanner30", "OtherBanner31", "OtherBanner32",
    "OtherBanner33", "OtherBanner34", "OtherBanner35", "OtherBanner36",
    "OtherBanner37", "OtherBanner38", "OtherBanner39", "OtherBanner4",
    "OtherBanner40", "OtherBanner41", "OtherBanner42", "OtherBanner43",
    "OtherBanner44", "OtherBanner45", "OtherBanner46", "OtherBanner47",
    "OtherBanner48", "OtherBanner49", "OtherBanner5", "OtherBanner50",
    "OtherBanner51", "OtherBanner52", "OtherBanner53", "OtherBanner54",
    "OtherBanner55", "OtherBanner56", "OtherBanner57", "OtherBanner58",
    "OtherBanner59", "OtherBanner6", "OtherBanner60", "OtherBanner61",
    "OtherBanner62", "OtherBanner63", "OtherBanner64", "OtherBanner65",
    "OtherBanner66", "OtherBanner67", "OtherBanner68", "OtherBanner69",
    "OtherBanner7", "OtherBanner70", "OtherBanner71", "OtherBanner72",
    "OtherBanner73", "OtherBanner74", "OtherBanner75", "OtherBanner76",
    "OtherBanner77", "OtherBanner78", "OtherBanner8", "OtherBanner9",
    "S11FNCS", "S8StormKing", "StandardBanner1", "StandardBanner10",
    "StandardBanner11", "StandardBanner12", "StandardBanner13", "StandardBanner14",
    "StandardBanner15", "StandardBanner16", "StandardBanner17", "StandardBanner18",
    "StandardBanner19", "StandardBanner2", "StandardBanner20", "StandardBanner21",
    "StandardBanner22", "StandardBanner23", "StandardBanner24", "StandardBanner25",
    "StandardBanner26", "StandardBanner27", "StandardBanner28", "StandardBanner29",
    "StandardBanner3", "StandardBanner30", "StandardBanner31", "StandardBanner4",
    "StandardBanner5", "StandardBanner6", "StandardBanner7", "StandardBanner8",
    "StandardBanner9", "StarlightBanner1", "StarlightBanner2", "StarlightBanner3",
    "StarlightBanner4", "StarlightBanner5", "StarlightBanner6", "Storm",
    "SurvivalBannerCannyValleyComplete", "SurvivalBannerHolidayEasy", "SurvivalBannerHolidayHard", "SurvivalBannerHolidayMed",
    "SurvivalBannerPlankertonComplete", "SurvivalBannerStonewoodComplete", "SurvivalBannerStorm2018Easy", "SurvivalBannerStorm2018Hard",
    "SurvivalBannerStorm2018Med", "WargamesAnomaly", "WargamesGenerators", "WargamesLava",
    "WargamesMeteor", "WargamesOffspring", "WargamesOverload", "WargamesPods",
    "WargamesRiotcity", "WargamesSaucer", "WargamesTelebomb", "WargamesTiki",
    "WargamesTornado", "WargamesTprifts", "Winter2018BearTrapFoot", "Winter2018Cooker",
    "Winter2018CrownFlame", "Winter2018GingerbreadMan", "Winter2018IcicleCluster", "Winter2018Krampus",
    "Winter2018SnowmanBuried", "Winter2018Tower", "Winter2018Wave30Complete",
];

pub const BANNER_COLOR_IDS: &[&str] = &[
    "DefaultColor1", "DefaultColor10", "DefaultColor11", "DefaultColor12",
    "DefaultColor13", "DefaultColor14", "DefaultColor15", "DefaultColor16",
    "DefaultColor17", "DefaultColor18", "DefaultColor19", "DefaultColor2",
    "DefaultColor20", "DefaultColor21", "DefaultColor22", "DefaultColor23",
    "DefaultColor24", "DefaultColor25", "DefaultColor26", "DefaultColor27",
    "DefaultColor28", "DefaultColor29", "DefaultColor3", "DefaultColor30",
    "DefaultColor31", "DefaultColor32", "DefaultColor33", "DefaultColor34",
    "DefaultColor35", "DefaultColor36", "DefaultColor37", "DefaultColor38",
    "DefaultColor39", "DefaultColor4", "DefaultColor40", "DefaultColor41",
    "DefaultColor42", "DefaultColor43", "DefaultColor44", "DefaultColor5",
    "DefaultColor6", "DefaultColor7", "DefaultColor8", "DefaultColor9",
];

fn icon_lookup() -> &'static HashMap<String, &'static str> {
    static LOOKUP: OnceLock<HashMap<String, &'static str>> = OnceLock::new();
    LOOKUP.get_or_init(|| {
        BANNER_ICON_IDS
            .iter()
            .map(|id| (id.to_ascii_lowercase(), *id))
            .collect()
    })
}

fn color_lookup() -> &'static HashMap<String, &'static str> {
    static LOOKUP: OnceLock<HashMap<String, &'static str>> = OnceLock::new();
    LOOKUP.get_or_init(|| {
        BANNER_COLOR_IDS
            .iter()
            .map(|id| (id.to_ascii_lowercase(), *id))
            .collect()
    })
}

/// Strip a template prefix ("HomebaseBannerIcon:", "HomebaseBannerColor:") and return the bare id.
pub fn strip_banner_prefix<'a>(raw: &'a str, prefix: &str) -> &'a str {
    let trimmed = raw.trim();
    let bare = trimmed.rsplit(':').next().unwrap_or(trimmed).trim();
    let _ = prefix;
    bare
}

pub fn canonical_banner_icon(raw: &str) -> Option<&'static str> {
    let bare = strip_banner_prefix(raw, "HomebaseBannerIcon");
    if bare.is_empty() {
        return None;
    }
    icon_lookup().get(&bare.to_ascii_lowercase()).copied()
}

pub fn canonical_banner_color(raw: &str) -> Option<&'static str> {
    let bare = strip_banner_prefix(raw, "HomebaseBannerColor");
    if bare.is_empty() {
        return None;
    }
    color_lookup().get(&bare.to_ascii_lowercase()).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_contains_defaults_and_resolves_case_insensitively() {
        assert_eq!(canonical_banner_icon("HomebaseBannerIcon:StandardBanner1"), Some("StandardBanner1"));
        assert_eq!(canonical_banner_icon("standardbanner1"), Some("StandardBanner1"));
        assert_eq!(canonical_banner_color("DefaultColor1"), Some("DefaultColor1"));
        assert_eq!(canonical_banner_icon("NotABanner"), None);
        assert!(BANNER_ICON_IDS.len() > 1000);
    }
}
