#![recursion_limit = "256"]

mod locker_image;

use futures_util::{SinkExt, StreamExt};
use project_r_shared::{
    generate_device_engine_ini, is_private_lan_ipv4, is_supported_build_version, ProjectRConfig,
    RaikaSource, RaikaSyncRequest, TargetDevicePlatform,
};

use reqwest::Client;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

const DISCORD_API_BASE: &str = "https://discord.com/api/v10";
const DISCORD_GATEWAY_URL: &str = "wss://gateway.discord.gg/?v=10&encoding=json";
const COLOR_RED: u32 = 0xDC2626;
const COLOR_GOLD: u32 = 0xF59E0B;
const COLOR_GREEN: u32 = 0x16A34A;
const COLOR_BLUE: u32 = 0x3B82F6;

#[derive(Clone)]
struct BotRuntimeState {
    backend_online: bool,
    discord_ipc_connected: bool,
    discord_gateway_online: bool,
    active_version: String,
    vbucks: i64,
    progression_mode: String,
    registered_commands: usize,
}

fn http_get_json_sync(addr: &str, path: &str) -> Option<Value> {
    let mut stream = if let Ok(sock_addr) = addr.parse::<SocketAddr>() {
        TcpStream::connect_timeout(&sock_addr, Duration::from_millis(250)).ok()?
    } else {
        TcpStream::connect(addr).ok()?
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let req = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).ok()?;
    let mut resp = String::new();
    stream.read_to_string(&mut resp).ok()?;
    let (_, body) = resp.split_once("\r\n\r\n")?;
    serde_json::from_str(body).ok()
}

fn build_rich_presence_payload(
    cfg: &ProjectRConfig,
    state_text: &str,
    details_text: &str,
    start_ts: u64,
) -> String {
    json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": {
                "details": details_text,
                "state": state_text,
                "timestamps": { "start": start_ts },
                "assets": {
                    "large_image": "projectr_logo",
                    "large_text": format!("{} ({})", cfg.project.name, cfg.project.build_version)
                }
            }
        },
        "nonce": format!("projectr_{start_ts}")
    })
    .to_string()
}

#[cfg(windows)]
struct DiscordIpcClient {
    pipe: std::fs::File,
}

#[cfg(windows)]
impl DiscordIpcClient {
    fn connect(client_id: &str) -> Option<Self> {
        use std::fs::OpenOptions;

        for idx in 0..10 {
            let pipe_path = format!(r"\\.\pipe\discord-ipc-{idx}");
            if let Ok(mut pipe) = OpenOptions::new().read(true).write(true).open(&pipe_path) {
                let handshake = json!({
                    "v": 1,
                    "client_id": client_id
                })
                .to_string();
                if Self::write_frame(&mut pipe, 0, &handshake).is_ok()
                    && Self::read_frame(&mut pipe).is_some()
                {
                    return Some(Self { pipe });
                }
            }
        }
        None
    }

    fn write_frame(pipe: &mut std::fs::File, opcode: u32, payload: &str) -> std::io::Result<()> {
        let bytes = payload.as_bytes();
        let mut frame = Vec::with_capacity(8 + bytes.len());
        frame.extend_from_slice(&opcode.to_le_bytes());
        frame.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        frame.extend_from_slice(bytes);
        pipe.write_all(&frame)?;
        pipe.flush()
    }

    fn read_frame(pipe: &mut std::fs::File) -> Option<String> {
        let mut header = [0u8; 8];
        pipe.read_exact(&mut header).ok()?;
        let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        if len > 1024 * 1024 {
            return None;
        }
        let mut buf = vec![0u8; len];
        pipe.read_exact(&mut buf).ok()?;
        Some(String::from_utf8_lossy(&buf).to_string())
    }

    fn set_activity(&mut self, payload: &str) -> bool {
        if Self::write_frame(&mut self.pipe, 1, payload).is_err() {
            return false;
        }
        let _ = Self::read_frame(&mut self.pipe);
        true
    }
}

fn spawn_bot_status_server(port: u16, shared: Arc<Mutex<BotRuntimeState>>) {
    std::thread::spawn(move || {
        let addr = format!("127.0.0.1:{port}");
        let Ok(listener) = TcpListener::bind(&addr) else {
            return;
        };
        for mut stream in listener.incoming().flatten() {
            let mut req_buf = [0u8; 1024];
            let _ = stream.read(&mut req_buf);
            let snapshot = shared
                .lock()
                .map(|g| {
                    json!({
                        "status": "ok",
                        "bot": "ProjectR-Bot",
                        "backendOnline": g.backend_online,
                        "discordConnected": g.discord_ipc_connected || g.discord_gateway_online,
                        "discordIpcConnected": g.discord_ipc_connected,
                        "discordGatewayOnline": g.discord_gateway_online,
                        "registeredCommands": g.registered_commands,
                        "activeVersion": g.active_version,
                        "vbucks": g.vbucks,
                        "progressionMode": g.progression_mode
                    })
                    .to_string()
                })
                .unwrap_or_else(|_| "{}".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                snapshot.len(),
                snapshot
            );
            let _ = stream.write_all(resp.as_bytes());
        }
    });
}

fn slash_command_definitions() -> Value {
    json!([
        {
            "name": "fngg",
            "description": "Export your Project R locker to a Fortnite.gg shareable locker link with founder milestones",
            "type": 1,
            "options": [
                {
                    "name": "user",
                    "description": "Optional user account ID or display name",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "status",
            "description": "Show live Project R backend, active Fortnite season, and launcher status",
            "type": 1
        },
        {
            "name": "stats",
            "description": "View or modify Locker items, V-Bucks, Wins, Eliminations, and BP Level without launching the game",
            "type": 1,
            "options": [
                {
                    "name": "wins",
                    "description": "Set Career Victory Royales count",
                    "type": 4,
                    "required": false,
                    "min_value": 0,
                    "max_value": 100000
                },
                {
                    "name": "eliminations",
                    "description": "Set Career Eliminations count",
                    "type": 4,
                    "required": false,
                    "min_value": 0,
                    "max_value": 1000000
                },
                {
                    "name": "level",
                    "description": "Set Battle Pass Level (1 - 1000)",
                    "type": 4,
                    "required": false,
                    "min_value": 1,
                    "max_value": 1000
                }
            ]
        },
        {
            "name": "season",
            "description": "Switch the active Project R Fortnite build version (OT1 - 44.10)",
            "type": 1,
            "options": [{
                "name": "version",
                "description": "Target build version OT1 - 44.10 (e.g. 44.10, 31.40, 12.61, 8.51, OT6.5)",
                "type": 3,
                "required": true
            }]
        },
        {
            "name": "chapter",
            "description": "Switch the active Project R build to a Chapter's flagship version (Chapters 1 - 8)",
            "type": 1,
            "options": [{
                "name": "number",
                "description": "Chapter number (1 - 8)",
                "type": 4,
                "required": true,
                "min_value": 1,
                "max_value": 8
            }]
        },
        {
            "name": "lockout",
            "description": "Admin: lock Item Shop purchases for a duration (0 minutes clears lockout)",
            "type": 1,
            "options": [{
                "name": "minutes",
                "description": "Lockout duration in minutes (0 - 10080)",
                "type": 4,
                "required": true,
                "min_value": 0,
                "max_value": 10080
            }]
        },
        {
            "name": "launcher",
            "description": "Control or check ProjectR-Launcher.exe session, playlist, and AI bots",
            "type": 1,
            "options": [
                {
                    "name": "action",
                    "description": "Action to send to ProjectR-Launcher.exe",
                    "type": 3,
                    "required": true,
                    "choices": [
                        { "name": "Status", "value": "status" },
                        { "name": "Prepare Build Folder", "value": "prepare" },
                        { "name": "Launch Game Session", "value": "launch" },
                        { "name": "Stop Game Session", "value": "stop" }
                    ]
                },
                {
                    "name": "playlist",
                    "description": "Game mode / playlist ID",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "Battle Royale (Solo)", "value": "Playlist_DefaultSolo" },
                        { "name": "Zero Build (Solo)", "value": "Playlist_NoBuildBR_Solo" },
                        { "name": "Reload (Solo)", "value": "Playlist_BlastBerry_Solo" },
                        { "name": "Reload (Squads)", "value": "Playlist_BlastBerry_Squads" },
                        { "name": "Party Royale", "value": "Playlist_Papaya" },
                        { "name": "Creative", "value": "Playlist_PlaygroundV2" },
                        { "name": "Save the World (Twine Peaks)", "value": "Playlist_Campaign_TwinePeaks" }
                    ]
                },
                {
                    "name": "bots",
                    "description": "AI Bot Fill count (0 - 99)",
                    "type": 4,
                    "required": false,
                    "min_value": 0,
                    "max_value": 99
                },
                {
                    "name": "version",
                    "description": "Optional build version override (OT1 - 44.10)",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "check",
            "description": "Render an all-in-one 2K composite PNG locker & STW check",
            "type": 1,
            "options": [
                {
                    "name": "user",
                    "description": "Optional: saved account label or ID",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "view",
                    "description": "Composite PNG layout mode",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "All-in-One Summary", "value": "summary" },
                        { "name": "Full Locker", "value": "full" },
                        { "name": "Exclusives & OG Only", "value": "exclusives" },
                        { "name": "STW Deep Dive", "value": "stw" }
                    ]
                }
            ]
        },
        {
            "name": "login",
            "description": "Save Epic Device Auth credentials encrypted with AES-256-GCM at rest",
            "type": 1
        },
        {
            "name": "accounts",
            "description": "List saved checker accounts or switch the active account",
            "type": 1,
            "options": [
                {
                    "name": "switch",
                    "description": "Account ID to switch active",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "privacy",
            "description": "Toggle hiding Display Name, Account ID, and V-Bucks on checker PNGs",
            "type": 1,
            "options": [
                { "name": "hide_name", "description": "Hide Display Name", "type": 5, "required": false },
                { "name": "hide_id", "description": "Hide Account ID", "type": 5, "required": false },
                { "name": "hide_vbucks", "description": "Hide V-Bucks balance", "type": 5, "required": false }
            ]
        },
        {
            "name": "locker",
            "description": "Generate an AK47 x Fortnite.gg locker collage PNG (or toggle unlock_all/progression)",
            "type": 1,
            "options": [
                {
                    "name": "user",
                    "description": "Optional: player display name or account ID",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "source",
                    "description": "Locker data source",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "Account", "value": "account" },
                        { "name": "Equipped Loadout (1:1)", "value": "equipped" },
                        { "name": "Fortnite.gg ID/URL", "value": "fortnite_gg" },
                        { "name": "athena.json", "value": "athena_json" }
                    ]
                },
                {
                    "name": "target",
                    "description": "Optional: Fortnite.gg ID/URL, custom athena.json path, or leave blank for synced Vault",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "theme",
                    "description": "Visual renderer theme",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "AK47 (1:1)", "value": "ak47" },
                        { "name": "AK47 Square Loadout Card", "value": "ak47_square" },
                        { "name": "Fortnite.gg Grid", "value": "fortnite_gg" }
                    ]
                },
                {
                    "name": "category",
                    "description": "Category section filter",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "All (Show Everything)", "value": "all" },
                        { "name": "Skins / Outfits", "value": "skins" },
                        { "name": "Back Blings", "value": "back_blings" },
                        { "name": "Pickaxes", "value": "pickaxes" },
                        { "name": "Gliders", "value": "gliders" },
                        { "name": "Emotes", "value": "emotes" },
                        { "name": "Wraps", "value": "wraps" },
                        { "name": "Contrails", "value": "contrails" },
                        { "name": "Kicks", "value": "kicks" },
                        { "name": "Vehicles", "value": "vehicles" },
                        { "name": "Jam Tracks", "value": "jam_tracks" },
                        { "name": "Extras", "value": "extras" },
                        { "name": "Exclusives", "value": "exclusives" }
                    ]
                },
                {
                    "name": "season",
                    "description": "Chapter or Season filter (e.g. all, ch1..ch8, s1..s44, og, remix)",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "sort",
                    "description": "Item sort order",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "Rarity", "value": "rarity" },
                        { "name": "Price (V-Bucks)", "value": "price" },
                        { "name": "Season", "value": "season" },
                        { "name": "Alphabetical", "value": "alphabetical" }
                    ]
                },
                {
                    "name": "exclusives_only",
                    "description": "Only show OG / Exclusive highlighted items",
                    "type": 5,
                    "required": false
                },
                {
                    "name": "mode",
                    "description": "Optional: toggle vault mode without generating an image",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "Unlock All (OT1 through v44.10)", "value": "unlock_all" },
                        { "name": "Progression Mode", "value": "progression" }
                    ]
                }
            ]
        },
        {
            "name": "equip",
            "description": "Equip any PNG-verified Fortnite cosmetic (and optional variant) to your live locker",
            "type": 1,
            "options": [
                {
                    "name": "slot",
                    "description": "Locker slot to update",
                    "type": 3,
                    "required": true,
                    "choices": [
                        { "name": "Outfit (Character)", "value": "Character" },
                        { "name": "Back Bling", "value": "Backpack" },
                        { "name": "Pickaxe", "value": "Pickaxe" },
                        { "name": "Glider", "value": "Glider" },
                        { "name": "Contrail", "value": "SkyDiveContrail" },
                        { "name": "Emote (Dance)", "value": "Dance" },
                        { "name": "Wrap", "value": "ItemWrap" },
                        { "name": "Loading Screen", "value": "LoadingScreen" },
                        { "name": "Music Pack", "value": "MusicPack" },
                        { "name": "Shoes (Kicks)", "value": "Shoes" },
                        { "name": "Car Body", "value": "CarBody" },
                        { "name": "Jam Track", "value": "JamTrack" }
                    ]
                },
                {
                    "name": "cosmetic_name_or_id",
                    "description": "Cosmetic name or template ID (e.g. Renegade Raider or CID_028_Athena_Commando_F)",
                    "type": 3,
                    "required": true
                },
                {
                    "name": "variant",
                    "description": "Optional edit style variant tag (e.g. Mat1, Purple Glow, Gold)",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "grant",
            "description": "Admin: Grant a specific cosmetic by name or template ID with PNG preview",
            "type": 1,
            "options": [{
                "name": "cosmetic_name_or_id",
                "description": "Cosmetic name or template ID (e.g. Black Knight or AthenaCharacter:CID_035...)",
                "type": 3,
                "required": true
            }]
        },
        {
            "name": "grant-all-clean",
            "description": "Admin: Grant all clean released cosmetics (excludes TBD, unreleased, defaults, and NPCs)",
            "type": 1
        },
        {
            "name": "vbucks",
            "description": "Set your offline Project R V-Bucks balance",
            "type": 1,
            "options": [{
                "name": "amount",
                "description": "V-Bucks balance (0 - 1,000,000)",
                "type": 4,
                "required": true,
                "min_value": 0,
                "max_value": 1000000
            }]
        },
        {
            "name": "peely",
            "description": "Set Solid Gold Peely (to Level 350) or Scratched 8-Ball corruption %",
            "type": 1,
            "options": [
                {
                    "name": "skin",
                    "description": "Target progressive skin",
                    "type": 3,
                    "required": true,
                    "choices": [
                        { "name": "Golden Peely", "value": "peely" },
                        { "name": "Scratched 8-Ball", "value": "8ball" }
                    ]
                },
                {
                    "name": "percent",
                    "description": "Completion percentage (0 - 100)",
                    "type": 4,
                    "required": true,
                    "min_value": 0,
                    "max_value": 100
                }
            ]
        },
        {
            "name": "shop",
            "description": "View today's 24h ProjectR-ShopAI rotation or force a refresh",
            "type": 1,
            "options": [{
                "name": "rotate",
                "description": "Force a new 24h AI Item Shop rotation",
                "type": 5,
                "required": false
            }]
        },
        {
            "name": "stw",
            "description": "List playable Save the World missions (Stonewood through Twine Peaks PL 145)",
            "type": 1
        },
        {
            "name": "shield",
            "description": "Inspect ProjectR-Shield integrity and loopback endpoint bindings",
            "type": 1
        },
        {
            "name": "platform",
            "description": "Configure target device (Linux, Mac M1-M6+, Xbox Dev Mode, PS5, Laptop, Handheld)",
            "type": 1,
            "options": [
                {
                    "name": "device",
                    "description": "Target device profile",
                    "type": 3,
                    "required": true,
                    "choices": [
                        { "name": "Windows Desktop (x64)", "value": "windows_desktop" },
                        { "name": "Gaming Laptop (144Hz+ DX12)", "value": "gaming_laptop" },
                        { "name": "Windows Handheld (ROG Ally / Legion Go / Claw)", "value": "handheld_windows" },
                        { "name": "Linux Desktop (Ubuntu / Fedora / Arch / Proton)", "value": "linux_desktop" },
                        { "name": "Steam Deck / Linux Handheld (SteamOS)", "value": "handheld_linux" },
                        { "name": "Chromebook (ChromeOS Linux / Crostini / Android)", "value": "chromebook" },
                        { "name": "Mac (Apple Silicon M1-M6+ & Intel)", "value": "mac_apple" },
                        { "name": "Xbox Dev Mode (Series X|S / One)", "value": "xbox_dev_mode" },
                        { "name": "Jailbroken PS5 (etaHEN / kstuff + Itemzflow)", "value": "ps5_jailbroken" }
                    ]
                },
                {
                    "name": "host_ip",
                    "description": "Private LAN IP of host Mac/PC (e.g. 192.168.1.50) for Xbox Dev Mode or PS5",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "presets",
            "description": "Shows your BR locker presets.",
            "type": 1
        },
        {
            "name": "backpack",
            "description": "Shows your STW backpack inventory.",
            "type": 1
        },
        {
            "name": "claim",
            "description": "Claim STW rewards, mission alerts, or reward caches",
            "type": 1,
            "options": [{
                "name": "type",
                "description": "Claim type",
                "type": 3,
                "required": false,
                "choices": [
                    { "name": "All Rewards & Chests", "value": "all" },
                    { "name": "Mission Alerts", "value": "alerts" },
                    { "name": "Reward Caches", "value": "caches" }
                ]
            }]
        },
        {
            "name": "stwshop",
            "description": "Save the World daily shop and purchases",
            "type": 1,
            "options": [{
                "name": "action",
                "description": "Shop action",
                "type": 3,
                "required": false,
                "choices": [
                    { "name": "View Shop", "value": "view" },
                    { "name": "Buy All Items", "value": "buyall" }
                ]
            }]
        },
        {
            "name": "stw-quests",
            "description": "Save the World quest log and details",
            "type": 1,
            "options": [{
                "name": "mode",
                "description": "Quest action",
                "type": 3,
                "required": false,
                "choices": [
                    { "name": "View Quest Log", "value": "view" },
                    { "name": "Quest Details", "value": "detail" }
                ]
            }]
        },
        {
            "name": "stw-profile",
            "description": "View Save the World Power Level, F.O.R.T. stats, Founder tier, Commander PNG, and Ventures",
            "type": 1,
            "options": [{
                "name": "user",
                "description": "Optional account ID or username",
                "type": 3,
                "required": false
            }]
        },
        {
            "name": "stw-grant",
            "description": "Admin: Grant an STW schematic (WID_*), Hero (HID_*), or Mythic Survivor (SID_*)",
            "type": 1,
            "options": [
                {
                    "name": "template_id",
                    "description": "Example: Schematic:SID_Assualt_Auto_Founder_SR_Ore_T05 or WID_* / HID_*",
                    "type": 3,
                    "required": true
                },
                {
                    "name": "level",
                    "description": "Item level (1 - 60)",
                    "type": 4,
                    "required": false,
                    "min_value": 1,
                    "max_value": 60
                },
                {
                    "name": "godroll",
                    "description": "Apply max legendary perks (godroll)",
                    "type": 5,
                    "required": false
                }
            ]
        },
        {
            "name": "stw-founder",
            "description": "Admin: Grant Save the World Founder tier schematics and Athena Founder cosmetics",
            "type": 1,
            "options": [{
                "name": "tier",
                "description": "Founder Edition tier",
                "type": 3,
                "required": true,
                "choices": [
                    { "name": "Standard", "value": "standard" },
                    { "name": "Deluxe", "value": "deluxe" },
                    { "name": "Super Deluxe", "value": "super_deluxe" },
                    { "name": "Limited", "value": "limited" },
                    { "name": "Ultimate (Nocturno + Masamune)", "value": "ultimate" }
                ]
            }]
        },
        {
            "name": "stw-pickaxes",
            "description": "Unlock all 7 Save the World Pickaxe upgrade tiers in Athena",
            "type": 1
        },
        {
            "name": "stw-banners",
            "description": "Unlock STW Endurance, Frostnite, Dungeons, and Founder banners in Athena",
            "type": 1
        },
        {
            "name": "stw-autosquad",
            "description": "Auto-slot highest-rarity matching personality Survivor Leads & Squads in campaign",
            "type": 1
        },
        {
            "name": "stw-claim-daily",
            "description": "Claim active STW Daily Quests and rewards with live XMPP refresh",
            "type": 1
        },
        {
            "name": "stw-exclusives",
            "description": "List, inspect, grant, or max verified STW Founder, Platform, Event & Mythic items",
            "type": 1,
            "options": [
                {
                    "name": "list",
                    "description": "List verified retail STW exclusives & render PNG showcase card",
                    "type": 1,
                    "options": [{
                        "name": "category",
                        "description": "Optional filter category",
                        "type": 3,
                        "required": false,
                        "choices": [
                            { "name": "Founders Pack", "value": "founders" },
                            { "name": "Platform & Promo", "value": "platform_promo" },
                            { "name": "Starter Packs", "value": "starter_packs" },
                            { "name": "Event & Mythics", "value": "event_mythics" },
                            { "name": "Cross-Mode BR", "value": "cross_mode_br" }
                        ]
                    }]
                },
                {
                    "name": "grant",
                    "description": "Grant an STW exclusive bundle (Admins/Mods in Online Progression; open in Sandbox)",
                    "type": 1,
                    "options": [
                        {
                            "name": "user",
                            "description": "Target account ID or player name",
                            "type": 3,
                            "required": true
                        },
                        {
                            "name": "bundle",
                            "description": "Verified STW exclusive bundle key",
                            "type": 3,
                            "required": true,
                            "choices": [
                                { "name": "Founders Ultimate (Nocturno + All Limited)", "value": "founders_ultimate" },
                                { "name": "Founders Limited (4 Class Pairs)", "value": "founders_limited" },
                                { "name": "Platform PS+ & Xbox Exclusives", "value": "platform_ps_xbox" },
                                { "name": "Starter Packs All (Legacy & Vaulted)", "value": "starter_packs_all" },
                                { "name": "Battle Breakers (Razor & Kurohomura)", "value": "battle_breakers" },
                                { "name": "Birthday Event Exclusives", "value": "birthday_heroes" },
                                { "name": "Storm King Mythics (All 5)", "value": "storm_king_mythics" }
                            ]
                        }
                    ]
                },
                {
                    "name": "inspect",
                    "description": "Inspect a single verified STW exclusive hero or schematic",
                    "type": 1,
                    "options": [{
                        "name": "item_id",
                        "description": "Template ID or item name (e.g. Nocturno)",
                        "type": 3,
                        "required": true
                    }]
                },
                {
                    "name": "max",
                    "description": "Max STW Mythics, Founders, PL 145 Survivor Squads & Sandbox Modded Presets",
                    "type": 1,
                    "options": [{
                        "name": "include_modded",
                        "description": "Include PL 144 Double-Element presets (Offline / Sandbox only)",
                        "type": 5,
                        "required": false
                    }]
                }
            ]
        },
        {
            "name": "fngg",
            "description": "Export your Project R locker to a shareable Fortnite.gg link with Founder stats",
            "type": 1,
            "options": [{
                "name": "user",
                "description": "Optional: player display name or account ID",
                "type": 3,
                "required": false
            }]
        },
        {
            "name": "import-raika",
            "description": "Start/complete a Raika OAuth check or import a Raika JSON export",
            "type": 1,
            "options": [
                {
                    "name": "file",
                    "description": "Raika JSON export or raw athena.json attachment (.json)",
                    "type": 11,
                    "required": false
                },
                {
                    "name": "query",
                    "description": "Optional check ID (chk_...); leave blank to start a new OAuth check",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "auth_code",
                    "description": "Optional check ID alias (chk_...); Raika uses Epic OAuth links now",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "mode",
                    "description": "Merge with current locker (default) or replace cosmetics",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "Merge (deduplicate)", "value": "merge" },
                        { "name": "Replace (keep loadouts & currency)", "value": "overwrite" }
                    ]
                },
                {
                    "name": "build",
                    "description": "Target build version (default 14.60)",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "account",
                    "description": "Optional target account ID (admins/bot-owners only)",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "fngg-import",
            "description": "Import a Fortnite.GG locker URL or JSON export into your Project R locker",
            "type": 1,
            "options": [
                {
                    "name": "url",
                    "description": "Fortnite.GG locker share URL (https://fortnite.gg/my-locker?items=...)",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "file",
                    "description": "Fortnite.GG locker JSON export attachment (.json)",
                    "type": 11,
                    "required": false
                },
                {
                    "name": "mode",
                    "description": "Merge with current locker (default) or replace cosmetics",
                    "type": 3,
                    "required": false,
                    "choices": [
                        { "name": "Merge (deduplicate)", "value": "merge" },
                        { "name": "Replace (keep loadouts & currency)", "value": "overwrite" }
                    ]
                },
                {
                    "name": "build",
                    "description": "Target build version (default 14.60)",
                    "type": 3,
                    "required": false
                },
                {
                    "name": "account",
                    "description": "Optional target account ID (admins/bot-owners only)",
                    "type": 3,
                    "required": false
                }
            ]
        },
        {
            "name": "fngg-export",
            "description": "Export your Project R locker as Fortnite.GG IDs and a shareable JSON file",
            "type": 1,
            "options": [
                {
                    "name": "account",
                    "description": "Optional target account ID (admins/bot-owners only)",
                    "type": 3,
                    "required": false
                }
            ]
        }
    ])
}

fn opt_str<'a>(options: &'a [Value], key: &str) -> Option<&'a str> {
    options
        .iter()
        .find(|o| o["name"].as_str() == Some(key))
        .and_then(|o| o["value"].as_str())
}

fn opt_i64(options: &[Value], key: &str) -> Option<i64> {
    options
        .iter()
        .find(|o| o["name"].as_str() == Some(key))
        .and_then(|o| o["value"].as_i64())
}

fn opt_bool(options: &[Value], key: &str) -> Option<bool> {
    options
        .iter()
        .find(|o| o["name"].as_str() == Some(key))
        .and_then(|o| o["value"].as_bool())
}

fn map_chapter_to_build_version(chapter: i64) -> Option<&'static str> {
    match chapter {
        1 => Some("10.40"),
        2 => Some("12.61"),
        3 => Some("20.40"),
        4 => Some("27.00"),
        5 => Some("31.40"),
        6 => Some("33.00"),
        7 => Some("40.00"),
        8 => Some("44.10"),
        _ => None,
    }
}

fn is_mutating_admin_command(cmd_name: &str, options: &[Value]) -> bool {
    match cmd_name {
        "season"
        | "chapter"
        | "grant"
        | "grant-all-clean"
        | "lockout"
        | "vbucks"
        | "peely"
        | "platform"
        | "stw-grant"
        | "stw-founder" => true,
        "locker" => opt_str(options, "mode").is_some(),
        "shop" => opt_bool(options, "rotate") == Some(true),
        _ => false,
    }
}

fn with_admin_secret(req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    if let Ok(secret) = std::env::var("PROJECTR_ADMIN_SECRET") {
        let trimmed = secret.trim();
        if !trimmed.is_empty() {
            return req.header("X-ProjectR-Admin-Secret", trimmed);
        }
    }
    req
}

fn is_authorized_admin(interaction_data: &Value) -> bool {
    const PERM_ADMINISTRATOR: u64 = 0x8;
    let user_id = interaction_data["member"]["user"]["id"]
        .as_str()
        .or_else(|| interaction_data["user"]["id"].as_str())
        .unwrap_or("")
        .trim();

    let owner_id = std::env::var("DISCORD_OWNER_ID").unwrap_or_default();
    if !owner_id.trim().is_empty() && !user_id.is_empty() && owner_id.trim() == user_id {
        return true;
    }

    let dev_ids = std::env::var("PROJECTR_DEV_DISCORD_IDS").unwrap_or_default();
    if !dev_ids.trim().is_empty() && !user_id.is_empty() {
        if dev_ids
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .any(|id| id == user_id)
        {
            return true;
        }
    }

    if let Some(perms_str) = interaction_data["member"]["permissions"].as_str() {
        if let Ok(bits) = perms_str.parse::<u64>() {
            return (bits & PERM_ADMINISTRATOR) != 0;
        }
        return false;
    }

    // Fail-closed if explicit owner/dev IDs are configured on non-guild interactions.
    owner_id.trim().is_empty() && dev_ids.trim().is_empty()
}

fn is_authorized_stw_mod_or_admin(interaction_data: &Value) -> bool {
    if is_authorized_admin(interaction_data) {
        return true;
    }
    const PERM_MANAGE_GUILD: u64 = 0x20;
    const PERM_MODERATE_MEMBERS: u64 = 0x10000000000;
    if let Some(perms_str) = interaction_data["member"]["permissions"].as_str() {
        if let Ok(bits) = perms_str.parse::<u64>() {
            return (bits & (PERM_MANAGE_GUILD | PERM_MODERATE_MEMBERS)) != 0;
        }
    }
    false
}

fn extract_equipped_loadout_slots(vault: &Value) -> locker_image::EquippedLoadoutSlots {
    let eq = &vault["equipped"];
    let opt_field = |k: &str| {
        eq[k]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    };
    let mut dances = Vec::new();
    if let Some(arr) = eq["dances"].as_array() {
        for d in arr.iter().take(6) {
            if let Some(s) = d.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                dances.push(s.to_string());
            }
        }
    } else if let Some(single) = opt_field("emote") {
        dances.push(single);
    }
    let mut wraps = Vec::new();
    if let Some(arr) = eq["wraps"].as_array() {
        for w in arr.iter().take(7) {
            if let Some(s) = w.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                wraps.push(s.to_string());
            }
        }
    } else if let Some(single) = opt_field("wrap") {
        wraps.push(single);
    }
    locker_image::EquippedLoadoutSlots {
        character: opt_field("character"),
        backpack: opt_field("backpack"),
        pickaxe: opt_field("pickaxe"),
        glider: opt_field("glider"),
        contrail: opt_field("contrail"),
        shoes: opt_field("shoes"),
        banner_icon: opt_field("banner_icon"),
        dances,
        wraps,
    }
}

const PORTAL_VAULT_PATH: &str = "ProjectR_Data/portal_vault.json";

fn infer_item_category(template_id: &str) -> &'static str {
    let prefix = template_id.split(':').next().unwrap_or("");
    match prefix {
        "AthenaCharacter" => "Outfit",
        "AthenaBackpack" => "Back Bling",
        "AthenaPickaxe" => "Pickaxe",
        "AthenaGlider" => "Glider",
        "AthenaDance" => "Emote",
        "AthenaItemWrap" => "Wrap",
        "CosmeticShoes" => "Kicks",
        p if p.starts_with("VehicleCosmetics") => "Vehicle",
        p if p.starts_with("Sparks") => "Instrument",
        _ => "Other",
    }
}

fn prettify_template_name(template_id: &str) -> String {
    let tail = template_id.split(':').nth(1).unwrap_or(template_id);
    let cleaned = tail.replace('_', " ");
    if cleaned.trim().is_empty() {
        template_id.to_string()
    } else {
        cleaned.trim().to_string()
    }
}

fn load_or_init_portal_vault(cfg: &ProjectRConfig) -> Value {
    if let Ok(raw) = std::fs::read_to_string(PORTAL_VAULT_PATH) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            return val;
        }
    }
    json!({
        "accountId": "ProjectR_Offline_Account",
        "displayName": "ProjectRPlayer",
        "buildVersion": cfg.project.build_version,
        "progressionMode": "unlock_all",
        "vbucks": cfg.economy.starting_vbucks,
        "returnTickets": 3,
        "battlePassLevel": 200,
        "xp": 16000000,
        "solidGoldPeelyPercent": 100,
        "scratched8BallPercent": 100,
        "stwPowerLevel": 145,
        "stwTwinePeaksUnlocked": true,
        "targetDevice": "windows_desktop",
        "lanHostIp": "127.0.0.1",
        "playlistId": "Playlist_DefaultSolo",
        "botCount": 99,
        "launcherPendingAction": Value::Null,
        "sessionActive": false,
        "lastModifiedBy": "ProjectR-Bot",
        "stats": {
            "wins": 42,
            "eliminations": 618,
            "matchesPlayed": 114,
            "stwMissionsCompleted": 29,
            "creativeMinutes": 240
        },
        "equipped": {
            "character": "AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold",
            "backpack": "AthenaBackpack:BID_004_BlackKnight",
            "pickaxe": "AthenaPickaxe:HalloweenScythe",
            "glider": "AthenaGlider:Glider_ID_001_Shark",
            "emote": "AthenaDance:EID_TakeTheL",
            "wrap": "AthenaItemWrap:Wrap_042_Gold",
            "shoes": "CosmeticShoes:Shoes_AirJordan1_Chicago",
            "vehicle": "VehicleCosmetics_Body:CarBody_Octane_Classic"
        },
        "grantedItems": [],
        "shopOffers": [
            { "offerId": "offer_default_0", "title": "Renegade Raider", "section": "Featured", "priceVbucks": 1200 },
            { "offerId": "offer_default_1", "title": "Skull Trooper (Purple Glow)", "section": "Featured", "priceVbucks": 1500 },
            { "offerId": "offer_default_2", "title": "Star Wand", "section": "Daily", "priceVbucks": 800 },
            { "offerId": "offer_default_3", "title": "Griddy", "section": "Daily", "priceVbucks": 500 }
        ]
    })
}

fn save_portal_vault(vault: &mut Value, actor: &str) {
    vault["lastModifiedBy"] = Value::String(actor.to_string());
    if let Some(parent) = Path::new(PORTAL_VAULT_PATH).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(serialized) = serde_json::to_string_pretty(vault) {
        let _ = std::fs::write(PORTAL_VAULT_PATH, serialized);
    }
}

#[derive(Debug, Clone)]
struct SlashCommandReply {
    title: String,
    description: String,
    color: u32,
    thumbnail_png: Option<String>,
    link_button: Option<(String, String)>,
}

impl SlashCommandReply {
    fn simple(title: impl Into<String>, description: impl Into<String>, color: u32) -> Self {
        Self {
            title: title.into(),
            description: description.into(),
            color,
            thumbnail_png: None,
            link_button: None,
        }
    }

    fn with_png(
        title: impl Into<String>,
        description: impl Into<String>,
        color: u32,
        candidate_url: Option<String>,
    ) -> Self {
        let verified = candidate_url.filter(|u| locker_image::is_allowed_png_url(u));
        Self {
            title: title.into(),
            description: description.into(),
            color,
            thumbnail_png: verified,
            link_button: None,
        }
    }

    /// Attach an interactive link button. Only Fortnite.gg URLs are allowed.
    fn with_link_button(mut self, label: impl Into<String>, url: impl Into<String>) -> Self {
        let url = url.into();
        if url.starts_with("https://fortnite.gg/") && url.len() <= 2048 {
            self.link_button = Some((label.into(), url));
        }
        self
    }
}

fn resolve_official_png_url_from_bare(bare_id: &str) -> Option<String> {
    let clean = bare_id.trim();
    if clean.is_empty() {
        return None;
    }
    let gg = locker_image::load_gg_items_map();
    let lower = clean.to_ascii_lowercase();
    let canon = locker_image::resolve_legacy_alias(&lower);
    if let Some(num) = gg.get(&lower).or_else(|| gg.get(canon)) {
        return Some(format!("https://fortnite.gg/img/items/{num}/icon.png"));
    }
    let url = format!("https://fortnite-api.com/images/cosmetics/br/{canon}/icon.png");
    if locker_image::is_allowed_png_url(&url) {
        Some(url)
    } else {
        None
    }
}

async fn execute_slash_command(
    client: &Client,
    cfg: &ProjectRConfig,
    command_name: &str,
    options: &[Value],
    invoker: &str,
) -> SlashCommandReply {
    let http_base = format!("http://{}", cfg.http_addr());
    let admin_base = format!("http://{}", cfg.admin_addr());
    let actor = format!("Discord (@{invoker})");
    const COLOR_GOLD: u32 = 0xF59E0B;
    const COLOR_GREEN: u32 = 0x16A34A;
    const COLOR_RED: u32 = 0xDC2626;

    match command_name {
        "status" => {
            let health = client.get(format!("{http_base}/health")).send().await;
            let vault = client
                .get(format!("{admin_base}/api/projectr/admin/vault"))
                .send()
                .await;
            let launcher = client
                .get(format!("{admin_base}/api/projectr/launcher/remote"))
                .send()
                .await;

            match health {
                Ok(resp) if resp.status().is_success() => {
                    let h: Value = resp.json().await.unwrap_or_default();
                    let v: Value = match vault {
                        Ok(vr) if vr.status().is_success() => vr.json().await.unwrap_or_default(),
                        _ => Value::Null,
                    };
                    let l: Value = match launcher {
                        Ok(lr) if lr.status().is_success() => lr.json().await.unwrap_or_default(),
                        _ => Value::Null,
                    };
                    let ver = h["version"].as_str().unwrap_or(&cfg.project.build_version);
                    let vbucks = v["vbucks"].as_i64().unwrap_or(cfg.economy.starting_vbucks);
                    let mode = v["progression_mode"].as_str().unwrap_or("unlock_all");
                    let session_on = l["session_active"].as_bool().unwrap_or(false);
                    let playlist = l["playlist_id"].as_str().unwrap_or("Playlist_DefaultSolo");
                    let bots = l["bot_count"].as_u64().unwrap_or(99);
                    SlashCommandReply::simple(
                        format!("Project R Online — v{ver}"),
                        format!(
                            "**Backend:** `127.0.0.1:{}` (Online)\n**GameServer:** `127.0.0.1:{}` (`{} Hz`)\n**Launcher Session:** `{}`\n**Playlist / Bots:** `{playlist}` (`{bots}` AI bots)\n**Locker Mode:** `{mode}`\n**V-Bucks:** `{vbucks}`",
                            cfg.network.http_eos_port,
                            cfg.network.gameserver_udp_port,
                            cfg.network.net_tick_rate,
                            if session_on { "Running" } else { "Standby" }
                        ),
                        COLOR_GREEN,
                    )
                }
                _ => {
                    let v = load_or_init_portal_vault(cfg);
                    let ver = v["buildVersion"].as_str().unwrap_or(&cfg.project.build_version);
                    let mode = v["progressionMode"].as_str().unwrap_or("unlock_all");
                    let vbucks = v["vbucks"].as_i64().unwrap_or(cfg.economy.starting_vbucks);
                    let level = v["battlePassLevel"].as_i64().unwrap_or(200);
                    let device = v["targetDevice"].as_str().unwrap_or("windows_desktop");
                    let playlist = v["playlistId"].as_str().unwrap_or("Playlist_DefaultSolo");
                    let bots = v["botCount"].as_u64().unwrap_or(99);
                    let item_count = v["grantedItems"].as_array().map(|a| a.len()).unwrap_or(0);
                    SlashCommandReply::simple(
                        format!("Project R Vault (Standby) — v{ver}"),
                        format!(
                            "**Game Client:** `Closed / Standby` (Edits apply directly without launching)\n**Locker Mode:** `{mode}` (`{item_count}` tracked items)\n**V-Bucks:** `{vbucks}` | **BP Level:** `{level}`\n**Target Device:** `{device}` | **Playlist:** `{playlist}` (`{bots}` AI bots)"
                        ),
                        COLOR_GOLD,
                    )
                }
            }
        }
        "stats" => {
            let mut v = load_or_init_portal_vault(cfg);
            let set_wins = opt_i64(options, "wins");
            let set_elims = opt_i64(options, "eliminations");
            let set_level = opt_i64(options, "level");
            let updated_any = set_wins.is_some() || set_elims.is_some() || set_level.is_some();

            if let Some(w) = set_wins {
                v["stats"]["wins"] = json!(w.clamp(0, 100_000));
            }
            if let Some(e) = set_elims {
                v["stats"]["eliminations"] = json!(e.clamp(0, 1_000_000));
            }
            if let Some(lvl) = set_level {
                let clamped = lvl.clamp(1, 1_000);
                v["battlePassLevel"] = json!(clamped);
                v["xp"] = json!(clamped * 80_000);
            }
            if updated_any {
                save_portal_vault(&mut v, &actor);
            }

            let name = v["displayName"].as_str().unwrap_or("ProjectRPlayer");
            let ver = v["buildVersion"].as_str().unwrap_or(&cfg.project.build_version);
            let mode = v["progressionMode"].as_str().unwrap_or("unlock_all");
            let vbucks = v["vbucks"].as_i64().unwrap_or(13500);
            let level = v["battlePassLevel"].as_i64().unwrap_or(200);
            let wins = v["stats"]["wins"].as_i64().unwrap_or(0);
            let elims = v["stats"]["eliminations"].as_i64().unwrap_or(0);
            let matches = v["stats"]["matchesPlayed"].as_i64().unwrap_or(0);
            let peely = v["solidGoldPeelyPercent"].as_i64().unwrap_or(100);
            let eight_ball = v["scratched8BallPercent"].as_i64().unwrap_or(100);
            let stw_pl = v["stwPowerLevel"].as_i64().unwrap_or(145);

            SlashCommandReply::simple(
                if updated_any {
                    format!("Updated Locker & Career Stats — {name}")
                } else {
                    format!("Locker & Career Stats — {name}")
                },
                format!(
                    "**Active Season:** `v{ver}` | **Locker Mode:** `{mode}`\n**V-Bucks:** `{vbucks}` | **BP Level:** `{level}`\n**Wins:** `{wins}` | **Eliminations:** `{elims}` | **Matches:** `{matches}`\n**Golden Peely:** `{peely}%` | **Scratched 8-Ball:** `{eight_ball}%` | **STW:** `PL {stw_pl}`"
                ),
                if updated_any { COLOR_GREEN } else { COLOR_GOLD },
            )
        }
        "season" => {
            let version = opt_str(options, "version").unwrap_or("44.10").trim().trim_start_matches(['v', 'V']);
            if !is_supported_build_version(version) {
                return SlashCommandReply::simple(
                    "Unsupported Season",
                    format!("Version `{version}` is outside the supported range `OT1 – 44.10`."),
                    COLOR_RED,
                );
            }
            let mut v = load_or_init_portal_vault(cfg);
            v["buildVersion"] = json!(version);
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/season"))
                    .json(&json!({ "build_version": version })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    SlashCommandReply::simple(
                        format!("Switched Active Season to v{version}"),
                        format!(
                            "Calendar & Athena profile updated to Season `{}` (`v{version}`).",
                            body["seasonNum"].as_u64().unwrap_or(44)
                        ),
                        COLOR_GREEN,
                    )
                }
                _ => SlashCommandReply::simple(
                    format!("Switched Vault Season to v{version}"),
                    "Saved directly to `portal_vault.json` without needing the game launched.",
                    COLOR_GREEN,
                ),
            }
        }
        "chapter" => {
            let chapter_num = opt_i64(options, "number").unwrap_or(5);
            let Some(version) = map_chapter_to_build_version(chapter_num) else {
                return SlashCommandReply::simple(
                    "Unsupported Chapter",
                    format!("Chapter `{chapter_num}` is outside supported range `1 – 8`."),
                    COLOR_RED,
                );
            };
            let mut v = load_or_init_portal_vault(cfg);
            v["buildVersion"] = json!(version);
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/season"))
                    .json(&json!({ "build_version": version })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::simple(
                    format!("Switched to Chapter {chapter_num} (v{version})"),
                    format!("Calendar & Athena profile updated to Chapter `{chapter_num}` (`v{version}`)."),
                    COLOR_GREEN,
                ),
                _ => SlashCommandReply::simple(
                    format!("Switched Vault to Chapter {chapter_num} (v{version})"),
                    "Saved directly to `portal_vault.json` without needing the game launched.",
                    COLOR_GREEN,
                ),
            }
        }
        "lockout" => {
            let minutes = opt_i64(options, "minutes").unwrap_or(0).clamp(0, 10_080);
            let now_secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let lockout_until = if minutes == 0 {
                0
            } else {
                now_secs.saturating_add((minutes as u64) * 60)
            };
            let mut v = load_or_init_portal_vault(cfg);
            v["shopLockoutUntil"] = json!(lockout_until);
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/shop/lockout"))
                    .json(&json!({ "minutes": minutes, "lockout_until": lockout_until })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::simple(
                    if minutes == 0 {
                        "Item Shop Lockout Cleared".to_string()
                    } else {
                        format!("Item Shop Locked for {minutes}m")
                    },
                    if minutes == 0 {
                        "Shop purchases are now unlocked on the backend and vault.".to_string()
                    } else {
                        format!("Shop purchases paused until unix `{lockout_until}`.")
                    },
                    COLOR_GREEN,
                ),
                _ => SlashCommandReply::simple(
                    if minutes == 0 {
                        "Item Shop Lockout Cleared (Vault)".to_string()
                    } else {
                        format!("Item Shop Locked for {minutes}m (Vault)")
                    },
                    "Saved lockout state to `portal_vault.json`; backend offline or rejected request.",
                    COLOR_GOLD,
                ),
            }
        }
        "launcher" => {
            let action = opt_str(options, "action").unwrap_or("status");
            if action == "status" {
                match client
                    .get(format!("{admin_base}/api/projectr/launcher/remote"))
                    .send()
                    .await
                {
                    Ok(r) if r.status().is_success() => {
                        let s: Value = r.json().await.unwrap_or_default();
                        return SlashCommandReply::simple(
                            "ProjectR-Launcher Status",
                            format!(
                                "**Session Active:** `{}`\n**Version:** `v{}`\n**Playlist:** `{}`\n**AI Bot Fill:** `{}`\n**Pending Action:** `{}`",
                                s["session_active"].as_bool().unwrap_or(false),
                                s["build_version"].as_str().unwrap_or("44.10"),
                                s["playlist_id"].as_str().unwrap_or("Playlist_DefaultSolo"),
                                s["bot_count"].as_u64().unwrap_or(99),
                                s["pending_action"].as_str().unwrap_or("none")
                            ),
                            COLOR_GOLD,
                        );
                    }
                    _ => {
                        let v = load_or_init_portal_vault(cfg);
                        return SlashCommandReply::simple(
                            "ProjectR-Launcher Standby Vault",
                            format!(
                                "**Session Active:** `{}`\n**Version:** `v{}`\n**Playlist:** `{}`\n**AI Bot Fill:** `{}`\n**Queued Action:** `{}`",
                                v["sessionActive"].as_bool().unwrap_or(false),
                                v["buildVersion"].as_str().unwrap_or("44.10"),
                                v["playlistId"].as_str().unwrap_or("Playlist_DefaultSolo"),
                                v["botCount"].as_u64().unwrap_or(99),
                                v["launcherPendingAction"].as_str().unwrap_or("none")
                            ),
                            COLOR_GOLD,
                        );
                    }
                }
            }

            let playlist_opt = opt_str(options, "playlist");
            let bots_opt = opt_i64(options, "bots").map(|b| b.clamp(0, 99) as u32);
            let ver_opt = opt_str(options, "version").map(|v| v.trim().trim_start_matches(['v', 'V']).to_string());
            if let Some(ref ver) = ver_opt {
                if !is_supported_build_version(ver) {
                    return SlashCommandReply::simple(
                        "Unsupported Build Version",
                        format!("Version `{ver}` is outside the supported range `OT1 – 44.10`."),
                        COLOR_RED,
                    );
                }
            }

            let mut v = load_or_init_portal_vault(cfg);
            v["launcherPendingAction"] = json!(action);
            if let Some(pl) = playlist_opt {
                v["playlistId"] = json!(pl);
            }
            if let Some(bots) = bots_opt {
                v["botCount"] = json!(bots);
            }
            if let Some(ref ver) = ver_opt {
                v["buildVersion"] = json!(ver);
            }
            if action == "launch" {
                v["sessionActive"] = json!(true);
            } else if action == "stop" {
                v["sessionActive"] = json!(false);
            }
            save_portal_vault(&mut v, &actor);

            let payload = json!({
                "action": action,
                "playlist_id": playlist_opt,
                "bot_count": bots_opt,
                "build_version": ver_opt,
                "requested_by": invoker
            });
            match client
                .post(format!("{admin_base}/api/projectr/launcher/remote"))
                .json(&payload)
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    let s: Value = r.json().await.unwrap_or_default();
                    SlashCommandReply::simple(
                        format!("Launcher Action Queued: {action}"),
                        format!(
                            "Sent `{action}` to `ProjectR-Launcher` (Version `v{}`, Playlist `{}`, Bots `{}`).",
                            s["build_version"].as_str().unwrap_or("44.10"),
                            s["playlist_id"].as_str().unwrap_or("Playlist_DefaultSolo"),
                            s["bot_count"].as_u64().unwrap_or(99)
                        ),
                        COLOR_GREEN,
                    )
                }
                _ => SlashCommandReply::simple(
                    format!("Launcher Preset Queued (Game Closed): {action}"),
                    format!(
                        "Saved `{action}` to `portal_vault.json` (Version `v{}`, Playlist `{}`, Bots `{}`).",
                        v["buildVersion"].as_str().unwrap_or("44.10"),
                        v["playlistId"].as_str().unwrap_or("Playlist_DefaultSolo"),
                        v["botCount"].as_u64().unwrap_or(99)
                    ),
                    COLOR_GREEN,
                ),
            }
        }
        "locker" => {
            let mode = if opt_str(options, "mode") == Some("progression") {
                "progression"
            } else {
                "unlock_all"
            };
            let mut v = load_or_init_portal_vault(cfg);
            v["progressionMode"] = json!(mode);
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/mode"))
                    .json(&json!({ "progression_mode": mode })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    SlashCommandReply::simple(
                        format!("Locker Mode Updated: {mode}"),
                        format!(
                            "Athena items synced (`{}` unlocked items). Live XMPP refresh pushed.",
                            body["athenaItemCount"].as_u64().unwrap_or(0)
                        ),
                        COLOR_GREEN,
                    )
                }
                _ => SlashCommandReply::simple(
                    format!("Locker Mode Saved: {mode}"),
                    "Saved directly to `portal_vault.json` without needing the game launched.",
                    COLOR_GREEN,
                ),
            }
        }
        "equip" => {
            let slot = opt_str(options, "slot").unwrap_or("Character").trim();
            let query = opt_str(options, "cosmetic_name_or_id").unwrap_or("").trim();
            let variant = opt_str(options, "variant").map(str::trim).filter(|s| !s.is_empty());
            if query.is_empty() {
                return SlashCommandReply::simple(
                    "Missing Cosmetic",
                    "Provide a cosmetic name or template ID to equip.",
                    COLOR_RED,
                );
            }
            let payload = json!({
                "slot": slot,
                "cosmetic": query,
                "variant": variant,
                "slot_index": 0
            });
            match client
                .post(format!("{http_base}/api/projectr/locker/equip"))
                .json(&payload)
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    let tid = body["templateId"].as_str().unwrap_or(query);
                    let bare = body["bareId"].as_str().unwrap_or(tid);
                    let name = body["name"].as_str().unwrap_or(bare);
                    let png_url = resolve_official_png_url_from_bare(bare);
                    SlashCommandReply::with_png(
                        format!("Equipped {name} ({slot})"),
                        format!(
                            "**Template:** `{tid}`\n**Variant:** `{}`\nLive XMPP `com.epicgames.mcp.profile_updated` pushed to client.",
                            variant.unwrap_or("Default")
                        ),
                        COLOR_GREEN,
                        png_url,
                    )
                }
                Ok(r) => {
                    let txt = r.text().await.unwrap_or_default();
                    SlashCommandReply::simple("Equip Failed", format!("Backend rejected equip: `{txt}`"), COLOR_RED)
                }
                Err(_) => {
                    let mut v = load_or_init_portal_vault(cfg);
                    let key = match slot.to_ascii_lowercase().as_str() {
                        "backpack" => "backpack",
                        "pickaxe" => "pickaxe",
                        "glider" => "glider",
                        "skydivecontrail" | "contrail" => "contrail",
                        "dance" | "emote" => "emote",
                        "itemwrap" | "wrap" => "wrap",
                        "shoes" | "kicks" => "shoes",
                        _ => "character",
                    };
                    v["equipped"][key] = json!(query);
                    save_portal_vault(&mut v, &actor);
                    let bare = query.split(':').last().unwrap_or(query);
                    SlashCommandReply::with_png(
                        format!("Equipped {bare} ({slot}) — Vault"),
                        format!("Saved `{query}` to `portal_vault.json` while backend is offline."),
                        COLOR_GOLD,
                        resolve_official_png_url_from_bare(bare),
                    )
                }
            }
        }
        "grant" => {
            let query = opt_str(options, "cosmetic_name_or_id")
                .or_else(|| opt_str(options, "template_id"))
                .unwrap_or("")
                .trim();
            if query.is_empty() || query.len() > 160 {
                return SlashCommandReply::simple(
                    "Invalid Cosmetic",
                    "Provide a cosmetic name or template ID like `Renegade Raider` or `AthenaCharacter:CID_028_Athena_Commando_F`.",
                    COLOR_RED,
                );
            }
            let lower_q = query.to_ascii_lowercase();
            if lower_q.contains("tbd") || lower_q.contains("placeholder") || lower_q.contains("devtest") || lower_q.contains("npc_") {
                return SlashCommandReply::simple(
                    "Blocked Unverified Item",
                    "Unverified/TBD/placeholder/NPC items are strictly excluded.",
                    COLOR_RED,
                );
            }

            let mut resolved_tid = query.to_string();
            let mut official_png: Option<String> = None;
            if let Ok(search_resp) = client
                .get(format!("{http_base}/api/assets/search"))
                .query(&[("q", query), ("clean_only", "true"), ("limit", "1")])
                .send()
                .await
            {
                if search_resp.status().is_success() {
                    if let Ok(body) = search_resp.json::<Value>().await {
                        if let Some(first) = body["items"].as_array().and_then(|a| a.first()) {
                            if let Some(tid) = first["template_id"].as_str() {
                                resolved_tid = tid.to_string();
                            }
                            official_png = first["png_url"]
                                .as_str()
                                .filter(|u| locker_image::is_allowed_png_url(u))
                                .map(ToString::to_string);
                        }
                    }
                }
            }
            if official_png.is_none() {
                let bare = resolved_tid.split(':').last().unwrap_or(&resolved_tid);
                official_png = resolve_official_png_url_from_bare(bare);
            }

            let mut v = load_or_init_portal_vault(cfg);
            let exists = v["grantedItems"]
                .as_array()
                .map(|arr| arr.iter().any(|x| x["templateId"].as_str().map(|s| s.eq_ignore_ascii_case(&resolved_tid)).unwrap_or(false)))
                .unwrap_or(false);
            if !exists {
                let season_added = v["buildVersion"].as_str().unwrap_or("44.10").to_string();
                let item = json!({
                    "templateId": resolved_tid,
                    "name": prettify_template_name(&resolved_tid),
                    "category": infer_item_category(&resolved_tid),
                    "rarity": "Epic",
                    "seasonAdded": season_added,
                    "grantedAt": "offline-bot"
                });
                if let Some(arr) = v["grantedItems"].as_array_mut() {
                    arr.insert(0, item);
                } else {
                    v["grantedItems"] = json!([item]);
                }
                save_portal_vault(&mut v, &actor);
            }

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/locker/grant"))
                    .json(&json!({ "template_id": resolved_tid })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::with_png(
                    "Cosmetic Granted",
                    format!("Granted `{resolved_tid}` to your locker with live XMPP refresh."),
                    COLOR_GREEN,
                    official_png,
                ),
                _ => SlashCommandReply::with_png(
                    "Cosmetic Granted to Vault",
                    format!("Added `{resolved_tid}` to `portal_vault.json` without needing the game launched."),
                    COLOR_GREEN,
                    official_png,
                ),
            }
        }
        "grant-all-clean" => {
            let mut v = load_or_init_portal_vault(cfg);
            v["progressionMode"] = json!("unlock_all");
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/locker/grant_all_clean"))
                    .json(&json!({})),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    let granted = body["granted"].as_u64().unwrap_or(0);
                    let skipped = body["skipped"].as_u64().unwrap_or(0);
                    SlashCommandReply::simple(
                        "Clean Full Locker Granted",
                        format!("Granted `{granted}` PNG-verified released cosmetics (`{skipped}` TBD/unreleased/NPC skipped) with live XMPP refresh."),
                        COLOR_GREEN,
                    )
                }
                Ok(r) => SlashCommandReply::simple(
                    "Grant-All-Clean Failed",
                    format!("Backend returned HTTP `{}` (ensure `/api/assets/sync` has been run).", r.status()),
                    COLOR_RED,
                ),
                Err(_) => SlashCommandReply::simple(
                    "Grant-All-Clean Queued (Vault)",
                    "Enabled `unlock_all` in `portal_vault.json` while backend is offline.",
                    COLOR_GOLD,
                ),
            }
        }
        "shop" => {
            let rotate = opt_bool(options, "rotate").unwrap_or(false);
            let resp = if rotate {
                client
                    .post(format!("{http_base}/api/projectr/shop/rotate"))
                    .json(&json!({}))
                    .send()
                    .await
            } else {
                client
                    .get(format!("{http_base}/fortnite/api/storefront/v2/catalog"))
                    .send()
                    .await
            };
            match resp {
                Ok(r) if r.status().is_success() => {
                    let s: Value = r.json().await.unwrap_or_default();
                    let mut lines = Vec::new();
                    let mut featured_png: Option<String> = None;
                    for section in ["featured", "daily", "curated_bundles"] {
                        if let Some(arr) = s[section].as_array() {
                            for item in arr.iter().take(4) {
                                let title = item["title"].as_str().unwrap_or("Item");
                                let price = item["price_vbucks"].as_i64().unwrap_or(0);
                                let season_tag = item["season"].as_str().or_else(|| item["chapter"].as_str()).unwrap_or("");
                                if featured_png.is_none() {
                                    featured_png = item["official_png_url"]
                                        .as_str()
                                        .filter(|u| locker_image::is_allowed_png_url(u))
                                        .map(ToString::to_string);
                                }
                                if season_tag.is_empty() {
                                    lines.push(format!("• **{title}** — `{price} V-Bucks`"));
                                } else {
                                    lines.push(format!("• **{title}** ({season_tag}) — `{price} V-Bucks`"));
                                }
                            }
                        }
                    }
                    let summary = s["curator_summary"].as_str().unwrap_or("ProjectR-ShopAI Catalog");
                    SlashCommandReply::with_png(
                        if rotate {
                            "ProjectR-ShopAI Rotated"
                        } else {
                            "ProjectR-ShopAI 24h Item Shop"
                        },
                        format!("{summary}\n\n{}", lines.join("\n")),
                        COLOR_GOLD,
                        featured_png,
                    )
                }
                _ => {
                    let mut v = load_or_init_portal_vault(cfg);
                    if rotate {
                        if let Some(arr) = v["shopOffers"].as_array_mut() {
                            if !arr.is_empty() {
                                arr.rotate_left(1);
                            }
                        }
                        save_portal_vault(&mut v, &actor);
                    }
                    let mut lines = Vec::new();
                    if let Some(arr) = v["shopOffers"].as_array() {
                        for item in arr.iter().take(8) {
                            let title = item["title"].as_str().unwrap_or("Item");
                            let section = item["section"].as_str().unwrap_or("Featured");
                            let price = item["priceVbucks"].as_i64().unwrap_or(0);
                            lines.push(format!("• **{title}** ({section}) — `{price} V-Bucks`"));
                        }
                    }
                    SlashCommandReply::simple(
                        if rotate {
                            "ProjectR-ShopAI Rotated (Vault)"
                        } else {
                            "ProjectR-ShopAI 24h Item Shop (Vault)"
                        },
                        lines.join("\n"),
                        COLOR_GOLD,
                    )
                }
            }
        }
        "stw-profile" => {
            let user = opt_str(options, "user").unwrap_or("ProjectR_OfflineUser");
            match client
                .get(format!("{http_base}/api/projectr/stw/profile"))
                .query(&[("account_id", user)])
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    let s: Value = r.json().await.unwrap_or_default();
                    let pl = s["powerLevel"].as_u64().unwrap_or(145);
                    let ventures = s["venturesLevel"].as_u64().unwrap_or(50);
                    let founder = s["founderTier"].as_str().unwrap_or("ultimate");
                    let vbucks = s["vbucks"].as_i64().unwrap_or(0);
                    let xray = s["xrayTickets"].as_i64().unwrap_or(0);
                    let fort = &s["fortStats"];
                    let hero_png = s["commanderHeroOfficialPng"]
                        .as_str()
                        .filter(|u| locker_image::is_allowed_png_url(u))
                        .map(ToString::to_string)
                        .or_else(|| resolve_official_png_url_from_bare("CID_017_Athena_Commando_M"));
                    SlashCommandReply::with_png(
                        format!("STW Profile — {user} (PL {pl})"),
                        format!(
                            "**Founder Tier:** `{founder}` | **Ventures:** `Lv.{ventures}`\n**F.O.R.T.:** Fortitude `{}` • Offense `{}` • Resistance `{}` • Tech `{}`\n**Balances:** `{vbucks} V-Bucks` | `{xray} X-Ray Tickets`",
                            fort["fortitude"].as_i64().unwrap_or(0),
                            fort["offense"].as_i64().unwrap_or(0),
                            fort["resistance"].as_i64().unwrap_or(0),
                            fort["tech"].as_i64().unwrap_or(0),
                        ),
                        COLOR_GOLD,
                        hero_png,
                    )
                }
                _ => {
                    let v = load_or_init_portal_vault(cfg);
                    let pl = v["stwPowerLevel"].as_i64().unwrap_or(145);
                    let vbucks = v["vbucks"].as_i64().unwrap_or(13500);
                    SlashCommandReply::simple(
                        format!("STW Profile (Offline Vault) — PL {pl}"),
                        format!("**Twine Peaks:** `{}` | **V-Bucks:** `{vbucks}`", v["stwTwinePeaksUnlocked"].as_bool().unwrap_or(true)),
                        COLOR_GOLD,
                    )
                }
            }
        }
        "stw-grant" => {
            let tid = opt_str(options, "template_id").unwrap_or("").trim();
            let level = opt_i64(options, "level").unwrap_or(50).clamp(1, 60) as u32;
            let godroll = opt_bool(options, "godroll").unwrap_or(false);
            if tid.is_empty() {
                return SlashCommandReply::simple("Missing Template ID", "Provide a STW Schematic (`WID_*`), Hero (`HID_*`), or Survivor (`SID_*`).", COLOR_RED);
            }
            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/stw/grant"))
                    .json(&json!({ "template_id": tid, "level": level, "godroll": godroll })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::simple(
                    "STW Item Granted",
                    format!("Granted `{tid}` (Lv.`{level}`, Godroll: `{godroll}`) to `campaign` with live XMPP refresh."),
                    COLOR_GREEN,
                ),
                Ok(r) => SlashCommandReply::simple("STW Grant Rejected", format!("HTTP `{}` from backend.", r.status()), COLOR_RED),
                Err(_) => SlashCommandReply::simple("Backend Offline", "Start `ProjectR-Backend` to grant STW campaign schematics/heroes.", COLOR_GOLD),
            }
        }
        "stw-founder" => {
            let tier = opt_str(options, "tier").unwrap_or("ultimate");
            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/stw/founder"))
                    .json(&json!({ "tier": tier })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::with_png(
                    format!("STW Founder Unlocked — {tier}"),
                    "Granted Founder schematic bundle (including Nocturno/Revolt tiers) plus Warpaint, Rose Team Leader, Founder's Glider & Umbrella in `athena`.",
                    COLOR_GREEN,
                    resolve_official_png_url_from_bare("CID_017_Athena_Commando_M"),
                ),
                Ok(r) => SlashCommandReply::simple("Founder Grant Rejected", format!("HTTP `{}` from backend.", r.status()), COLOR_RED),
                Err(_) => SlashCommandReply::simple("Backend Offline", "Start `ProjectR-Backend` to apply Founder entitlements.", COLOR_GOLD),
            }
        }
        "stw-pickaxes" => match client
            .post(format!("{http_base}/api/projectr/stw/pickaxes"))
            .json(&json!({}))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or_default();
                let count = body["pickaxesGranted"].as_u64().unwrap_or(7);
                SlashCommandReply::simple(
                    "STW Pickaxe Tiers Unlocked",
                    format!("Unlocked all `{count}` Save the World Pickaxe upgrade tiers (`Basic` through `Axehammer`) in `athena` with XMPP refresh."),
                    COLOR_GREEN,
                )
            }
            _ => SlashCommandReply::simple("Backend Offline", "Start `ProjectR-Backend` to unlock STW Pickaxes in Athena.", COLOR_GOLD),
        },
        "stw-banners" => match client
            .post(format!("{http_base}/api/projectr/stw/banners"))
            .json(&json!({}))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or_default();
                let count = body["bannersGranted"].as_u64().unwrap_or(10);
                SlashCommandReply::simple(
                    "STW Achievement Banners Unlocked",
                    format!("Unlocked `{count}` STW Endurance, Frostnite, Dungeons & Founder banners in `athena` with XMPP refresh."),
                    COLOR_GREEN,
                )
            }
            _ => SlashCommandReply::simple("Backend Offline", "Start `ProjectR-Backend` to unlock STW Banners.", COLOR_GOLD),
        },
        "stw-autosquad" => match client
            .post(format!("{http_base}/api/projectr/stw/autosquad"))
            .json(&json!({}))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or_default();
                let slotted = body["autosquad"]["slottedCount"].as_u64().unwrap_or(64);
                let pl = body["autosquad"]["estimatedPowerLevel"].as_u64().unwrap_or(145);
                SlashCommandReply::simple(
                    "STW Survivor Squads Auto-Slotted",
                    format!("Auto-slotted `{slotted}` highest-rarity personality-matched Survivors & Mythic Leads (**Estimated PL {pl}**) with XMPP refresh."),
                    COLOR_GREEN,
                )
            }
            _ => SlashCommandReply::simple("Backend Offline", "Start `ProjectR-Backend` to run STW Auto-Squad.", COLOR_GOLD),
        },
        "stw-claim-daily" => match client
            .post(format!("{http_base}/api/projectr/stw/claim_daily"))
            .json(&json!({ "type": "all" }))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or_default();
                let msg = body["message"].as_str().unwrap_or("Claimed active Daily Quests & login rewards.");
                SlashCommandReply::simple("STW Daily Rewards Claimed", msg.to_string(), COLOR_GREEN)
            }
            _ => SlashCommandReply::simple("Backend Offline", "Start `ProjectR-Backend` to claim STW Daily Quests.", COLOR_GOLD),
        },
        "vbucks" => {
            let amount = opt_i64(options, "amount").unwrap_or(13500).clamp(0, 1_000_000);
            let mut v = load_or_init_portal_vault(cfg);
            v["vbucks"] = json!(amount);
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/locker/set_vbucks"))
                    .json(&json!({ "amount": amount })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::simple(
                    "V-Bucks Updated",
                    format!("Offline balance set to **{amount} V-Bucks**."),
                    COLOR_GREEN,
                ),
                _ => SlashCommandReply::simple(
                    "V-Bucks Saved to Vault",
                    format!("Balance set to **{amount} V-Bucks** without needing the game launched."),
                    COLOR_GREEN,
                ),
            }
        }
        "peely" => {
            let skin = opt_str(options, "skin").unwrap_or("peely");
            let pct = opt_i64(options, "percent").unwrap_or(100).clamp(0, 100) as u32;
            let (tid, level, label) = if skin == "8ball" {
                (
                    "AthenaCharacter:CID_563_Athena_Commando_M_8Ball",
                    pct,
                    "Scratched 8-Ball",
                )
            } else {
                (
                    "AthenaCharacter:CID_694_Athena_Commando_M_BananaAgent_Gold",
                    (pct * 350) / 100,
                    "Solid Gold Peely",
                )
            };

            let mut v = load_or_init_portal_vault(cfg);
            if skin == "8ball" {
                v["scratched8BallPercent"] = json!(pct);
            } else {
                v["solidGoldPeelyPercent"] = json!(pct);
            }
            save_portal_vault(&mut v, &actor);

            match with_admin_secret(
                client
                    .post(format!("{admin_base}/api/projectr/admin/locker/progressive_level"))
                    .json(&json!({ "template_id": tid, "level": level })),
            )
            .send()
            .await
            {
                Ok(r) if r.status().is_success() => SlashCommandReply::simple(
                    format!("{label} Updated"),
                    format!("Set **{label}** to **{pct}%** (Level `{level}`)."),
                    COLOR_GREEN,
                ),
                _ => SlashCommandReply::simple(
                    format!("{label} Saved to Vault"),
                    format!("Set **{label}** to **{pct}%** (Level `{level}`) without needing the game launched."),
                    COLOR_GREEN,
                ),
            }
        }
        "stw" => match client
            .get(format!("{http_base}/api/projectr/stw/missions"))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let s: Value = r.json().await.unwrap_or_default();
                let pl = s["powerLevel"].as_u64().unwrap_or(145);
                let mut lines = Vec::new();
                if let Some(missions) = s["missions"].as_array() {
                    for m in missions {
                        let zone = m["zone_name"].as_str().unwrap_or("Zone");
                        let name = m["mission_name"].as_str().unwrap_or("Mission");
                        let vb = m["vbucks_reward"].as_i64().unwrap_or(200);
                        lines.push(format!("• **{zone}**: {name} (`+{vb} V-Bucks`)"));
                    }
                }
                SlashCommandReply::simple(
                    format!("Save the World — Power Level {pl}"),
                    format!("Twine Peaks & 144 Schematics Unlocked:\n\n{}", lines.join("\n")),
                    COLOR_GOLD,
                )
            }
            _ => {
                let v = load_or_init_portal_vault(cfg);
                let pl = v["stwPowerLevel"].as_u64().unwrap_or(145);
                SlashCommandReply::simple(
                    format!("Save the World — Power Level {pl}"),
                    "Twine Peaks & 144 Schematics Unlocked:\n\n• **Stonewood**: Fight the Storm (PL 5) (`+50 V-Bucks`)\n• **Plankerton**: Ride the Lightning (PL 34) (`+75 V-Bucks`)\n• **Canny Valley**: Deliver the Bomb (PL 70) (`+100 V-Bucks`)\n• **Twine Peaks**: Category 4 Storm (PL 145) (`+200 V-Bucks`)\n• **Twine Peaks**: Mythic Storm King (PL 140) (`+250 V-Bucks`)",
                    COLOR_GOLD,
                )
            }
        },
        "shield" => match client
            .get(format!("{admin_base}/api/projectr/shield/status"))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let s: Value = r.json().await.unwrap_or_default();
                let ver = s["shield_version"].as_str().unwrap_or("ProjectR-Shield");
                let isolated = s["offline_isolated"].as_bool().unwrap_or(true);
                let events = s["total_events"].as_u64().unwrap_or(0);
                let last = s["last_event"]["message"].as_str().unwrap_or("Nominal");
                SlashCommandReply::simple(
                    ver,
                    format!(
                        "**Loopback Isolation:** `{isolated}`\n**Telemetry Events:** `{events}`\n**Latest:** {last}"
                    ),
                    COLOR_GREEN,
                )
            }
            _ => {
                let v = load_or_init_portal_vault(cfg);
                SlashCommandReply::simple(
                    "ProjectR-Shield Isolation Status",
                    format!(
                        "**Loopback Isolation:** `true` (`127.0.0.1:3553`)\n**Target Device:** `{}`\n**Vault Sync:** Active without launching Fortnite",
                        v["targetDevice"].as_str().unwrap_or("windows_desktop")
                    ),
                    COLOR_GREEN,
                )
            }
        },
        "platform" => {
            let dev_raw = opt_str(options, "device").unwrap_or("windows_desktop");
            let Some(device) = TargetDevicePlatform::parse(dev_raw) else {
                return SlashCommandReply::simple(
                    "Unsupported Platform",
                    format!("Unknown target device `{dev_raw}`."),
                    COLOR_RED,
                );
            };
            let host_ip = opt_str(options, "host_ip").map(|s| s.trim()).unwrap_or("");
            if !host_ip.is_empty() && !is_private_lan_ipv4(host_ip) {
                return SlashCommandReply::simple(
                    "Invalid LAN Host IP",
                    "Use a private LAN IPv4 address (192.168.x.x, 10.x.x.x, 172.16.x.x, or 127.0.0.1).",
                    COLOR_RED,
                );
            }
            let effective_ip = if host_ip.is_empty() {
                cfg.advertised_host()
            } else {
                host_ip
            };

            let mut v = load_or_init_portal_vault(cfg);
            v["targetDevice"] = json!(device.id());
            v["lanHostIp"] = json!(effective_ip);
            save_portal_vault(&mut v, &actor);

            let payload = json!({
                "target_device": device,
                "lan_host_ip": effective_ip,
                "requested_by": invoker
            });
            let _ = client
                .post(format!("{admin_base}/api/projectr/launcher/remote"))
                .json(&payload)
                .send()
                .await;

            let ini_preview = generate_device_engine_ini(
                effective_ip,
                cfg.network.http_eos_port,
                cfg.network.xmpp_ws_port,
            );
            let extra = if device == TargetDevicePlatform::Ps5Jailbroken {
                "\n**PS5 PKG Fix:** Do NOT install native PS5 builds as `.pkg` (causes `CE-100028-1`). Copy decrypted folder to `/data/games/ProjectR/` or exFAT USB + enable `kstuff` -> launch directly via **Itemzflow**."
            } else {
                ""
            };
            SlashCommandReply::simple(
                format!("Target Device: {}", device.label()),
                format!(
                    "**Delivery:** {}\n**Bridge Host:** `{effective_ip}:{}`{extra}\n\n```ini\n{ini_preview}```",
                    device.delivery_method(),
                    cfg.network.http_eos_port
                ),
                COLOR_GREEN,
            )
        }
        "presets" => {
            let v = load_or_init_portal_vault(cfg);
            let name = v["displayName"].as_str().unwrap_or("ProjectRPlayer");
            let equipped = &v["equipped"];
            let char_id = equipped["character"].as_str().unwrap_or("none");
            let back_id = equipped["backpack"].as_str().unwrap_or("none");
            let pick_id = equipped["pickaxe"].as_str().unwrap_or("none");
            let glider_id = equipped["glider"].as_str().unwrap_or("none");
            let emote_id = equipped["emote"].as_str().unwrap_or("none");
            let wrap_id = equipped["wrap"].as_str().unwrap_or("none");
            let preset_count = v["presets"].as_array().map(|a| a.len()).unwrap_or(0);
            SlashCommandReply::simple(
                format!("BR Locker Presets — {name}"),
                format!(
                    "**Saved Presets:** `{preset_count}`\n**Outfit:** `{char_id}`\n**Back Bling:** `{back_id}`\n**Pickaxe:** `{pick_id}`\n**Glider:** `{glider_id}`\n**Emote:** `{emote_id}`\n**Wrap:** `{wrap_id}`"
                ),
                COLOR_GOLD,
            )
        }
        "backpack" => {
            let v = load_or_init_portal_vault(cfg);
            let pl = v["stwPowerLevel"].as_i64().unwrap_or(145);
            let twine = v["stwTwinePeaksUnlocked"].as_bool().unwrap_or(false);
            let granted = v["grantedItems"].as_array().map(|a| a.len()).unwrap_or(0);
            let stw_missions = v["stats"]["stwMissionsCompleted"].as_i64().unwrap_or(0);
            match client
                .get(format!("{admin_base}/api/projectr/admin/vault"))
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    let bv: Value = r.json().await.unwrap_or_default();
                    let b_vbucks = bv["vbucks"].as_i64().unwrap_or(0);
                    let b_items = bv["owned_item_count"].as_u64().unwrap_or(granted as u64);
                    SlashCommandReply::simple(
                        format!("STW Backpack & Storage (PL {pl})"),
                        format!(
                            "**Source:** Live Backend Vault\n**Twine Peaks:** `{}`\n**Completed Missions:** `{stw_missions}`\n**Vault Items:** `{b_items}` | **V-Bucks:** `{b_vbucks}`",
                            if twine { "Unlocked" } else { "Locked" }
                        ),
                        COLOR_GREEN,
                    )
                }
                _ => SlashCommandReply::simple(
                    format!("STW Backpack & Storage (PL {pl})"),
                    format!(
                        "**Source:** Offline `portal_vault.json`\n**Twine Peaks:** `{}`\n**Completed Missions:** `{stw_missions}`\n**Tracked Vault Items:** `{granted}`",
                        if twine { "Unlocked" } else { "Locked" }
                    ),
                    COLOR_GOLD,
                ),
            }
        }
        "claim" => {
            let claim_type = opt_str(options, "type").unwrap_or("all");
            match client
                .post(format!("{http_base}/api/projectr/stw/claim"))
                .json(&json!({ "type": claim_type }))
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    let msg = body["message"]
                        .as_str()
                        .unwrap_or("Claimed pending STW rewards.");
                    SlashCommandReply::simple(
                        "Save the World Rewards Claimed",
                        msg,
                        COLOR_GREEN,
                    )
                }
                Ok(r) => SlashCommandReply::simple(
                    "Claim Request Not Completed",
                    format!("Backend returned HTTP `{}` for `/api/projectr/stw/claim` (type `{claim_type}`).", r.status()),
                    COLOR_RED,
                ),
                Err(_) => SlashCommandReply::simple(
                    "Backend Offline",
                    format!("Start `ProjectR-Backend` to claim Save the World rewards (`type`: `{claim_type}`). No vault items were modified."),
                    COLOR_GOLD,
                ),
            }
        }
        "stwshop" => {
            let action = opt_str(options, "action").unwrap_or("view");
            let resp = client
                .get(format!("{http_base}/api/projectr/stw/missions"))
                .send()
                .await;
            match resp {
                Ok(r) if r.status().is_success() => {
                    let s: Value = r.json().await.unwrap_or_default();
                    let pl = s["powerLevel"].as_u64().unwrap_or(145);
                    let count = s["missions"].as_array().map(|a| a.len()).unwrap_or(0);
                    SlashCommandReply::simple(
                        format!("Save the World Shop ({action}) — PL {pl}"),
                        format!("Connected to live backend (`{count}` active STW missions). Use the portal Shop view or backend storefront API to purchase specific offers."),
                        COLOR_GOLD,
                    )
                }
                _ => {
                    let v = load_or_init_portal_vault(cfg);
                    let vbucks = v["vbucks"].as_i64().unwrap_or(0);
                    let offers = v["shopOffers"].as_array().map(|a| a.len()).unwrap_or(0);
                    SlashCommandReply::simple(
                        format!("Save the World Shop ({action}) — Offline"),
                        format!("Backend is offline. Cached vault balance: `{vbucks} V-Bucks` | Cached offers: `{offers}`."),
                        COLOR_GOLD,
                    )
                }
            }
        }
        "stw-quests" => {
            let mode = opt_str(options, "mode").unwrap_or("view");
            match client
                .get(format!("{http_base}/api/projectr/stw/missions"))
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    let s: Value = r.json().await.unwrap_or_default();
                    let pl = s["powerLevel"].as_u64().unwrap_or(145);
                    let mut lines = Vec::new();
                    if let Some(missions) = s["missions"].as_array() {
                        for m in missions.iter().take(if mode == "detail" { 10 } else { 5 }) {
                            let zone = m["zone_name"].as_str().unwrap_or("Zone");
                            let name = m["mission_name"].as_str().unwrap_or("Mission");
                            let vb = m["vbucks_reward"].as_i64().unwrap_or(0);
                            lines.push(format!("• **{zone}**: {name} (`+{vb} V-Bucks`)"));
                        }
                    }
                    SlashCommandReply::simple(
                        format!("Save the World Quest Log (PL {pl})"),
                        if lines.is_empty() {
                            "No active quests returned by backend.".to_string()
                        } else {
                            lines.join("\n")
                        },
                        COLOR_GREEN,
                    )
                }
                _ => {
                    let v = load_or_init_portal_vault(cfg);
                    let pl = v["stwPowerLevel"].as_i64().unwrap_or(145);
                    let done = v["stats"]["stwMissionsCompleted"].as_i64().unwrap_or(0);
                    let twine = v["stwTwinePeaksUnlocked"].as_bool().unwrap_or(false);
                    SlashCommandReply::simple(
                        format!("Save the World Quest Log (PL {pl}) — Offline"),
                        format!(
                            "**Completed Missions:** `{done}`\n**Twine Peaks:** `{}`\nStart `ProjectR-Backend` for live quest objectives.",
                            if twine { "Unlocked" } else { "Locked" }
                        ),
                        COLOR_GOLD,
                    )
                }
            }
        }
        "fngg" => {
            let portal_vault = load_or_init_portal_vault(cfg);
            let portal_name = portal_vault["displayName"]
                .as_str()
                .unwrap_or("")
                .trim()
                .to_string();
            let portal_account_id = portal_vault["accountId"]
                .as_str()
                .unwrap_or("")
                .trim()
                .to_string();
            let requested = opt_str(options, "user").map(str::trim).filter(|s| !s.is_empty());
            let target_account = match requested {
                None => "ProjectR_OfflineUser".to_string(),
                Some(raw)
                    if raw.eq_ignore_ascii_case(&portal_name) || raw == portal_account_id =>
                {
                    "ProjectR_OfflineUser".to_string()
                }
                Some(raw) => raw
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
                    .take(64)
                    .collect::<String>(),
            };
            let target_account = if target_account.is_empty() {
                "ProjectR_OfflineUser".to_string()
            } else {
                target_account
            };
            let url = format!(
                "{http_base}/api/project/accounts/{target_account}/fngg-link"
            );
            match client.get(&url).send().await {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    let link = body["url"].as_str().unwrap_or("").trim().to_string();
                    if !link.starts_with("https://fortnite.gg/") {
                        SlashCommandReply::simple(
                            "Fortnite.gg Export Failed",
                            "The backend did not return a valid Fortnite.gg locker link.",
                            COLOR_RED,
                        )
                    } else {
                        let display_name = body["displayName"]
                            .as_str()
                            .unwrap_or("ProjectRPlayer");
                        let created = body["created"]
                            .as_str()
                            .unwrap_or("2017-09-12T00:00:00.000Z");
                        let first_played = if created.starts_with("2017-09-12") {
                            "Sep 12, 2017".to_string()
                        } else {
                            created.split('T').next().unwrap_or("Sep 12, 2017").to_string()
                        };
                        let account_level = body["accountLevel"].as_u64().unwrap_or(1);
                        let book_level = body["bookLevel"].as_u64().unwrap_or(account_level);
                        let vbucks = body["vbucks"].as_i64().unwrap_or(0);
                        let wins = body["lifetimeWins"].as_u64().unwrap_or(0);
                        let exported = body["exportedCount"].as_u64().unwrap_or(0);
                        let unmapped = body["unmappedCount"].as_u64().unwrap_or(0);
                        SlashCommandReply::simple(
                            format!("{display_name} — Fortnite.gg Locker Export"),
                            format!(
                                "**First Played:** `{first_played}`\n**Account Level:** `{account_level}` | **Book Level:** `{book_level}`\n**V-Bucks:** `{vbucks}` | **Lifetime Wins:** `{wins}`\n**Exported Items:** `{exported}` | **Custom / Unmapped:** `{unmapped}`"
                            ),
                            COLOR_GOLD,
                        )
                        .with_link_button("Open in Fortnite.gg", link)
                    }
                }
                Ok(r) => SlashCommandReply::simple(
                    "Fortnite.gg Export Failed",
                    format!(
                        "Backend returned HTTP `{}` for `/api/project/accounts/{target_account}/fngg-link`.",
                        r.status()
                    ),
                    COLOR_RED,
                ),
                Err(_) => SlashCommandReply::simple(
                    "Backend Offline",
                    "Start `ProjectR-Backend` to build a Fortnite.gg locker link.",
                    COLOR_GOLD,
                ),
            }
        }
        other => SlashCommandReply::simple(
            "Unknown Command",
            format!("Unrecognized command `{other}`."),
            COLOR_RED,
        ),
    }
}

fn load_portal_vault_entries(
    cfg: &ProjectRConfig,
    index: &std::collections::HashMap<String, locker_image::CosmeticMeta>,
) -> (String, u32, Vec<locker_image::LockerRenderEntry>) {
    let v = load_or_init_portal_vault(cfg);
    let is_unlock_all = v["progressionMode"].as_str() == Some("unlock_all");
    let mut items = Vec::new();
    if is_unlock_all && !index.is_empty() {
        for meta in index.values() {
            items.push(locker_image::LockerRenderEntry {
                unlocked_styles: meta.style_count,
                meta: meta.clone(),
            });
        }
    } else if let Some(arr) = v["grantedItems"].as_array() {
        for it in arr {
            if let Some(tid) = it["templateId"].as_str() {
                let raw_id = tid.split(':').nth(1).unwrap_or(tid);
                if let Some(meta) = index.get(&raw_id.to_lowercase()) {
                    items.push(locker_image::LockerRenderEntry {
                        unlocked_styles: meta.style_count,
                        meta: meta.clone(),
                    });
                }
            }
        }
    }
    let display_name = v["displayName"].as_str().unwrap_or("ProjectRPlayer").to_string();
    let battle_pass_level = if is_unlock_all {
        v["battlePassLevel"].as_u64().unwrap_or(1000).max(1000) as u32
    } else {
        v["battlePassLevel"].as_u64().unwrap_or(1) as u32
    };
    (display_name, battle_pass_level, items)
}

async fn register_discord_slash_commands(
    client: &Client,
    token: &str,
    cfg: &ProjectRConfig,
) -> Result<usize, String> {
    let auth_header = format!("Bot {token}");
    let app_id = match client
        .get(format!("{DISCORD_API_BASE}/oauth2/applications/@me"))
        .header("Authorization", &auth_header)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let val: Value = resp.json().await.unwrap_or_default();
            val["id"]
                .as_str()
                .map(ToString::to_string)
                .unwrap_or_else(|| cfg.discord.client_id.clone())
        }
        _ => cfg.discord.client_id.clone(),
    };

    let commands = slash_command_definitions();
    let count = commands.as_array().map(|a| a.len()).unwrap_or(0);

    // Always register commands ONCE globally and clear any per-guild overrides
    // so Discord never displays duplicate commands in a server.
    let global_url = format!("{DISCORD_API_BASE}/applications/{app_id}/commands");
    let resp = client
        .put(&global_url)
        .header("Authorization", &auth_header)
        .header("User-Agent", "DiscordBot (ProjectR, 0.31.40)")
        .json(&commands)
        .send()
        .await
        .map_err(|e| format!("Failed registering slash commands: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("Discord command sync HTTP {status}: {text}"));
    }

    let mut guild_ids_to_clear: Vec<String> = Vec::new();
    let configured_guild = cfg.discord.guild_id.trim();
    if !configured_guild.is_empty() && configured_guild.chars().all(|c| c.is_ascii_digit()) {
        guild_ids_to_clear.push(configured_guild.to_string());
    }
    if let Ok(guilds_resp) = client
        .get(format!("{DISCORD_API_BASE}/users/@me/guilds"))
        .header("Authorization", &auth_header)
        .header("User-Agent", "DiscordBot (ProjectR, 0.31.40)")
        .send()
        .await
    {
        if guilds_resp.status().is_success() {
            if let Ok(arr) = guilds_resp.json::<Vec<Value>>().await {
                for g in arr {
                    if let Some(gid) = g["id"].as_str() {
                        if !guild_ids_to_clear.iter().any(|existing| existing == gid) {
                            guild_ids_to_clear.push(gid.to_string());
                        }
                    }
                }
            }
        }
    }
    for gid in guild_ids_to_clear {
        let _ = client
            .put(format!(
                "{DISCORD_API_BASE}/applications/{app_id}/guilds/{gid}/commands"
            ))
            .header("Authorization", &auth_header)
            .header("User-Agent", "DiscordBot (ProjectR, 0.31.40)")
            .json(&json!([]))
            .send()
            .await;
    }

    Ok(count)
}

const RAIKA_MAX_JSON_BYTES: usize = 10 * 1024 * 1024;
const FNGG_MAX_JSON_BYTES: usize = 5 * 1024 * 1024;

fn raika_embed(title: impl Into<String>, description: impl Into<String>, color: u32) -> Value {
    json!({
        "title": title.into(),
        "description": description.into(),
        "color": color,
    })
}

fn is_raika_admin(interaction_data: &Value) -> bool {
    // Require an explicit admin signal: guild Administrator permission, owner ID,
    // or a configured dev Discord ID. This prevents unlinked DM users from
    // being treated as bot owners when no owner/dev IDs are configured.
    let user_id = interaction_data["member"]["user"]["id"]
        .as_str()
        .or_else(|| interaction_data["user"]["id"].as_str())
        .unwrap_or("")
        .trim();
    if !user_id.is_empty() {
        if std::env::var("DISCORD_OWNER_ID")
            .unwrap_or_default()
            .trim()
            == user_id
        {
            return true;
        }
        if std::env::var("PROJECTR_DEV_DISCORD_IDS")
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .any(|id| id == user_id)
        {
            return true;
        }
    }
    if let Some(perms_str) = interaction_data["member"]["permissions"].as_str() {
        if let Ok(bits) = perms_str.parse::<u64>() {
            return (bits & 0x8) != 0;
        }
    }
    false
}

fn raika_error_embed(title: &str, description: impl Into<String>) -> (Value, Option<Value>) {
    (raika_embed(title, description, COLOR_RED), None)
}

fn sanitize_raika_account_id(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        .take(64)
        .collect();
    if cleaned.is_empty() || cleaned.len() > 64 {
        None
    } else {
        Some(cleaned)
    }
}

async fn handle_import_raika_interaction(
    client: &Client,
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
    cb_url: &str,
) {
    // Defer ephemerally so file download + backend lookup can take longer than 3 seconds.
    let _ = client
        .post(cb_url)
        .json(&json!({"type": 5, "data": {"flags": 64}}))
        .send()
        .await;

    let (embed, components) = build_raika_import_embed(client, cfg, data, options).await;
    let mut body = json!({ "embeds": [embed] });
    if let Some(comp) = components {
        body["components"] = comp;
    }

    let id = data["id"].as_str().unwrap_or("");
    let token = data["token"].as_str().unwrap_or("");
    let app_id = data["application_id"].as_str().unwrap_or("");
    if !id.is_empty() && !token.is_empty() && !app_id.is_empty() {
        let patch_url = format!(
            "{DISCORD_API_BASE}/webhooks/{app_id}/{token}/messages/@original"
        );
        let _ = client.patch(&patch_url).json(&body).send().await;
    }
}

async fn build_raika_import_embed(
    client: &Client,
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
) -> (Value, Option<Value>) {
    let query = opt_str(options, "query")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let auth_code = opt_str(options, "auth_code")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let file_option_present = options.iter().any(|o| o["name"].as_str() == Some("file"));
    if !file_option_present {
        if let Some(check_id) = query.or(auth_code) {
            if !check_id.starts_with("chk_") {
                return raika_error_embed(
                    "Raika Import — OAuth Check Required",
                    "Raika creates one-time Epic OAuth checks and no longer looks up accounts by username. Leave `query` blank to start a new check, or paste a check ID starting with `chk_`.",
                );
            }
        }
    }

    let build = opt_str(options, "build")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("14.60")
        .to_string();
    if !is_supported_build_version(&build) {
        return raika_error_embed(
            "Raika Import — Unsupported Build",
            format!("Target build `{build}` is not supported. Use a build such as `14.60` or `44.10`."),
        );
    }
    let mode = opt_str(options, "mode").unwrap_or("merge").trim().to_ascii_lowercase();
    let overwrite = matches!(mode.as_str(), "overwrite" | "replace" | "replace_cosmetics");

    let vault = load_or_init_portal_vault(cfg);
    let discord_user_id = data["member"]["user"]["id"]
        .as_str()
        .or_else(|| data["user"]["id"].as_str())
        .unwrap_or("")
        .trim();
    let is_admin = is_raika_admin(data);
    let account_id = if is_admin {
        if let Some(requested) = opt_str(options, "account")
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            match sanitize_raika_account_id(requested) {
                Some(id) => id,
                None => {
                    return raika_error_embed(
                        "Raika Import — Invalid Account",
                        "The `account` option must contain only letters, numbers, `_`, `-`, or `.` (max 64 chars).",
                    )
                }
            }
        } else {
            match vault["accountId"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                Some(id) => id.to_string(),
                None => {
                    return raika_error_embed(
                        "Raika Import — No Target Account",
                        "No portal vault account ID is available. Pass the `account` option.",
                    )
                }
            }
        }
    } else {
        let linked = !discord_user_id.is_empty()
            && vault["linkedDiscord"]["userId"].as_str().map(str::trim) == Some(discord_user_id);
        if !linked {
            return raika_error_embed(
                "Raika Import — Account Not Linked",
                "Link your Discord account on the Project R web portal first. Standard users can only import into their own linked account.",
            );
        }
        match vault["accountId"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => id.to_string(),
            None => {
                return raika_error_embed(
                    "Raika Import — No Target Account",
                    "The portal vault has no linked account ID.",
                )
            }
        }
    };

    let mut raw_payload: Option<Value> = None;
    if file_option_present {
        let attachment = options
            .iter()
            .find(|o| o["name"].as_str() == Some("file"))
            .and_then(|opt| {
                let value = &opt["value"];
                if let Some(id) = value.as_str() {
                    data["resolved"]["attachments"].get(id).cloned()
                } else if value.is_object() {
                    Some(value.clone())
                } else {
                    None
                }
            });
        let Some(attachment) = attachment else {
            return raika_error_embed(
                "Raika Import — Attachment Unavailable",
                "Could not resolve the uploaded `.json` attachment. Try uploading the file again.",
            );
        };
        let filename = attachment["filename"].as_str().unwrap_or("");
        if !filename.to_ascii_lowercase().ends_with(".json") {
            return raika_error_embed(
                "Raika Import — Invalid File Type",
                "Only `.json` Raika/athena exports are accepted.",
            );
        }
        if attachment["size"].as_u64().unwrap_or(0) > RAIKA_MAX_JSON_BYTES as u64 {
            return raika_error_embed(
                "Raika Import — File Too Large",
                "Raika JSON payloads are limited to 10 MB.",
            );
        }
        let Some(url) = attachment["url"].as_str().filter(|u| !u.trim().is_empty()) else {
            return raika_error_embed(
                "Raika Import — Attachment Unavailable",
                "The attachment has no download URL.",
            );
        };
        let response = match client
            .get(url)
            .timeout(Duration::from_secs(30))
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => {
                return raika_error_embed(
                    "Raika Import — Download Failed",
                    "Could not download the `.json` attachment from Discord.",
                )
            }
        };
        if !response.status().is_success() {
            return raika_error_embed(
                "Raika Import — Download Failed",
                format!("Discord returned HTTP {} for the attachment.", response.status()),
            );
        }
        let bytes = match response.bytes().await {
            Ok(b) => b,
            Err(_) => {
                return raika_error_embed(
                    "Raika Import — Download Failed",
                    "Could not read the `.json` attachment body.",
                )
            }
        };
        if bytes.len() > RAIKA_MAX_JSON_BYTES {
            return raika_error_embed(
                "Raika Import — File Too Large",
                "Raika JSON payloads are limited to 10 MB.",
            );
        }
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) => raw_payload = Some(v),
            Err(_) => {
                return raika_error_embed(
                    "Raika Import — Invalid JSON",
                    "The uploaded file is not valid JSON.",
                )
            }
        }
    }

    let source = if let Some(payload) = raw_payload {
        RaikaSource::RawJson { payload }
    } else {
        RaikaSource::ApiLookup {
            query: query.unwrap_or("").to_string(),
            authorization_code: auth_code.map(str::to_string),
        }
    };
    let request = RaikaSyncRequest {
        source,
        overwrite,
        target_build: Some(build),
        grant_variants: true,
        images: None,
    };
    let payload = match serde_json::to_value(&request) {
        Ok(v) => v,
        Err(_) => {
            return raika_error_embed(
                "Raika Import — Request Error",
                "Could not serialize the Raika import request.",
            )
        }
    };

    let url = format!(
        "http://{}/api/project/accounts/{}/connectors/raika",
        cfg.admin_addr(),
        account_id
    );
    let response = match with_admin_secret(
        client
            .post(&url)
            .timeout(Duration::from_secs(25))
            .json(&payload),
    )
    .send()
    .await
    {
        Ok(r) => r,
        Err(_) => {
            return raika_error_embed(
                "Raika Import — Backend Offline",
                "Start `ProjectR-Backend` and try again. The Discord bot never calls Raika directly.",
            )
        }
    };
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or_else(|_| {
        let snippet: String = text.trim().chars().take(500).collect();
        json!({
            "error": if snippet.is_empty() {
                format!("Backend returned HTTP {status}")
            } else {
                snippet
            }
        })
    });

    if status.as_u16() == 202 {
        let check_id = body["check_id"].as_str().unwrap_or("");
        let auth_url = body["auth_url"].as_str().unwrap_or("");
        let raika_status = body["raika_status"].as_str().unwrap_or("waiting_auth");
        let expires_at = body["auth_expires_at"].as_str().unwrap_or("");
        let mut description = format!(
            "**Account:** `{account_id}`\n**Status:** `{raika_status}`\nRaika requires Epic authorization to finish this check.\n\n**Check ID:** `{check_id}`\nOpen the authorization link and approve the check, then run `/import-raika query:{check_id}` to fetch and import the completed locker."
        );
        if !expires_at.is_empty() {
            description.push_str(&format!("\n**Link expires:** `{expires_at}`"));
        }
        if !auth_url.is_empty() {
            description.push_str(&format!("\n**Authorization URL:** {auth_url}"));
        }
        let embed = raika_embed("Raika Authorization Required", description, COLOR_GOLD);
        let components = if auth_url.starts_with("https://") && auth_url.len() <= 2048 {
            Some(json!([{
                "type": 1,
                "components": [{
                    "type": 2,
                    "style": 5,
                    "label": "Open Epic Authorization",
                    "url": auth_url
                }]
            }]))
        } else {
            None
        };
        return (embed, components);
    }

    if !status.is_success() {
        let title = if status.as_u16() == 503 {
            "Raika API Not Configured"
        } else {
            "Raika Import Failed"
        };
        let mut description = body["error"]
            .as_str()
            .unwrap_or("The backend rejected the Raika import.")
            .to_string();
        if let Some(code) = body["code"].as_str().filter(|s| !s.is_empty()) {
            description.push_str(&format!("\n**Code:** `{code}`"));
        }
        if let Some(retry) = body["retry_after"].as_str().filter(|s| !s.is_empty()) {
            description.push_str(&format!("\n**Retry after:** `{retry}` seconds"));
        }
        description.push_str(&format!("\n**HTTP Status:** `{}`", status.as_u16()));
        return raika_error_embed(title, description);
    }

    let imported = body["imported_count"].as_u64().unwrap_or(0);
    let duplicates = body["duplicate_count"].as_u64().unwrap_or(0);
    let skipped = body["skipped_incompatible_count"].as_u64().unwrap_or(0);
    let new_rvn = body["profile_revision"].as_i64().unwrap_or(0);
    let source_used = body["source_used"].as_str().unwrap_or("unknown");
    let mut lines = vec![
        format!("**Account:** `{account_id}`"),
        format!("**Source:** `{source_used}`"),
        format!("**Imported:** `{imported}`"),
        format!("**Duplicates skipped:** `{duplicates}`"),
        format!("**Incompatible skipped:** `{skipped}`"),
        format!("**New RVN:** `{new_rvn}`"),
    ];
    let mut categories: Vec<(String, u64)> = body["category_breakdown"]
        .as_object()
        .map(|map| {
            map.iter()
                .map(|(k, v)| (k.clone(), v.as_u64().unwrap_or(0)))
                .collect()
        })
        .unwrap_or_default();
    categories.sort_by(|a, b| a.0.cmp(&b.0));
    if categories.is_empty() {
        lines.push("**Category breakdown:** none".to_string());
    } else {
        let breakdown = categories
            .into_iter()
            .map(|(category, count)| format!("• **{category}:** `{count}`"))
            .collect::<Vec<_>>()
            .join("\n");
        lines.push(format!("**Category breakdown:**\n{breakdown}"));
    }
    let title = if imported == 0 {
        "Raika Import Complete — No New Items"
    } else {
        "Raika Import Complete"
    };
    let color = if imported == 0 { COLOR_GOLD } else { COLOR_GREEN };
    (raika_embed(title, lines.join("\n"), color), None)
}

fn resolve_connector_target_account(
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
    option_name: &str,
) -> Result<String, (Value, Option<Value>)> {
    let vault = load_or_init_portal_vault(cfg);
    if is_raika_admin(data) {
        if let Some(requested) = opt_str(options, option_name)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return sanitize_raika_account_id(requested).ok_or_else(|| {
                raika_error_embed(
                    "Connector — Invalid Account",
                    "The account option must contain only letters, numbers, `_`, `-`, or `.` (max 64 chars).",
                )
            });
        }
        return vault["accountId"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .ok_or_else(|| {
                raika_error_embed(
                    "Connector — No Target Account",
                    "No portal vault account ID is available. Pass the `account` option.",
                )
            });
    }
    let discord_user_id = data["member"]["user"]["id"]
        .as_str()
        .or_else(|| data["user"]["id"].as_str())
        .unwrap_or("")
        .trim();
    let linked = !discord_user_id.is_empty()
        && vault["linkedDiscord"]["userId"].as_str().map(str::trim) == Some(discord_user_id);
    if !linked {
        return Err(raika_error_embed(
            "Connector — Account Not Linked",
            "Link your Discord account on the Project R web portal first. Standard users can only sync their own linked account.",
        ));
    }
    vault["accountId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| {
            raika_error_embed(
                "Connector — No Target Account",
                "The portal vault has no linked account ID.",
            )
        })
}

async fn handle_fngg_import_interaction(
    client: &Client,
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
    cb_url: &str,
) {
    let _ = client
        .post(cb_url)
        .json(&json!({"type": 5, "data": {"flags": 64}}))
        .send()
        .await;

    let (embed, _) = build_fngg_import_embed(client, cfg, data, options).await;
    let id = data["id"].as_str().unwrap_or("");
    let token = data["token"].as_str().unwrap_or("");
    let app_id = data["application_id"].as_str().unwrap_or("");
    if !id.is_empty() && !token.is_empty() && !app_id.is_empty() {
        let patch_url = format!("{DISCORD_API_BASE}/webhooks/{app_id}/{token}/messages/@original");
        let _ = client
            .patch(&patch_url)
            .json(&json!({ "embeds": [embed] }))
            .send()
            .await;
    }
}

async fn build_fngg_import_embed(
    client: &Client,
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
) -> (Value, Option<Value>) {
    let url = opt_str(options, "url")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let file_option_present = options.iter().any(|o| o["name"].as_str() == Some("file"));
    if url.is_none() && !file_option_present {
        return raika_error_embed(
            "Fortnite.GG Import — Missing Source",
            "Provide a Fortnite.GG locker `url` or upload a Fortnite.GG `.json` file.",
        );
    }
    let build = opt_str(options, "build")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("14.60")
        .to_string();
    if !is_supported_build_version(&build) {
        return raika_error_embed(
            "Fortnite.GG Import — Unsupported Build",
            format!("Target build `{build}` is not supported. Use a build such as `14.60` or `44.10`."),
        );
    }
    let mode = opt_str(options, "mode")
        .unwrap_or("merge")
        .trim()
        .to_ascii_lowercase();
    let overwrite = matches!(mode.as_str(), "overwrite" | "replace" | "replace_cosmetics");
    let account_id = match resolve_connector_target_account(cfg, data, options, "account") {
        Ok(id) => id,
        Err(err) => return err,
    };

    let mut raw_payload: Option<Value> = None;
    if options.iter().any(|o| o["name"].as_str() == Some("file")) {
        let attachment = options
            .iter()
            .find(|o| o["name"].as_str() == Some("file"))
            .and_then(|opt| {
                let value = &opt["value"];
                if let Some(id) = value.as_str() {
                    data["resolved"]["attachments"].get(id).cloned()
                } else if value.is_object() {
                    Some(value.clone())
                } else {
                    None
                }
            });
        let Some(attachment) = attachment else {
            return raika_error_embed(
                "Fortnite.GG Import — Attachment Unavailable",
                "Could not resolve the uploaded `.json` attachment. Try uploading the file again.",
            );
        };
        let filename = attachment["filename"].as_str().unwrap_or("");
        if !filename.to_ascii_lowercase().ends_with(".json") {
            return raika_error_embed(
                "Fortnite.GG Import — Invalid File Type",
                "Only `.json` Fortnite.GG locker exports are accepted.",
            );
        }
        if attachment["size"].as_u64().unwrap_or(0) > FNGG_MAX_JSON_BYTES as u64 {
            return raika_error_embed(
                "Fortnite.GG Import — File Too Large",
                "Fortnite.GG JSON payloads are limited to 5 MB.",
            );
        }
        let Some(download_url) = attachment["url"].as_str().filter(|u| !u.trim().is_empty()) else {
            return raika_error_embed(
                "Fortnite.GG Import — Attachment Unavailable",
                "The attachment has no download URL.",
            );
        };
        let response = match client
            .get(download_url)
            .timeout(Duration::from_secs(30))
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => {
                return raika_error_embed(
                    "Fortnite.GG Import — Download Failed",
                    "Could not download the `.json` attachment from Discord.",
                )
            }
        };
        if !response.status().is_success() {
            return raika_error_embed(
                "Fortnite.GG Import — Download Failed",
                format!("Discord returned HTTP {} for the attachment.", response.status()),
            );
        }
        let bytes = match response.bytes().await {
            Ok(b) => b,
            Err(_) => {
                return raika_error_embed(
                    "Fortnite.GG Import — Download Failed",
                    "Could not read the `.json` attachment body.",
                )
            }
        };
        if bytes.len() > FNGG_MAX_JSON_BYTES {
            return raika_error_embed(
                "Fortnite.GG Import — File Too Large",
                "Fortnite.GG JSON payloads are limited to 5 MB.",
            );
        }
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) => raw_payload = Some(v),
            Err(_) => {
                return raika_error_embed(
                    "Fortnite.GG Import — Invalid JSON",
                    "The uploaded file is not valid JSON.",
                )
            }
        }
    }

    let source = if let Some(payload) = raw_payload {
        project_r_shared::FnggImportSource::FnggJson { payload }
    } else {
        project_r_shared::FnggImportSource::LockerUrl {
            url: url.unwrap_or_default(),
        }
    };
    let request = project_r_shared::FnggImportRequest {
        source,
        overwrite,
        target_build: Some(build),
        grant_variants: true,
    };
    let payload = match serde_json::to_value(&request) {
        Ok(v) => v,
        Err(_) => {
            return raika_error_embed(
                "Fortnite.GG Import — Request Error",
                "Could not serialize the Fortnite.GG import request.",
            )
        }
    };
    let backend_url = format!(
        "http://{}/api/project/accounts/{}/connectors/fngg/import",
        cfg.admin_addr(),
        account_id
    );
    let response = match with_admin_secret(
        client
            .post(&backend_url)
            .timeout(Duration::from_secs(25))
            .json(&payload),
    )
    .send()
    .await
    {
        Ok(r) => r,
        Err(_) => {
            return raika_error_embed(
                "Fortnite.GG Import — Backend Offline",
                "Start `ProjectR-Backend` and try again. The Discord bot never writes profiles directly.",
            )
        }
    };
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or_else(|_| {
        let snippet: String = text.trim().chars().take(500).collect();
        json!({
            "error": if snippet.is_empty() {
                format!("Backend returned HTTP {status}")
            } else {
                snippet
            }
        })
    });
    if !status.is_success() {
        let description = body["error"]
            .as_str()
            .unwrap_or("The backend rejected the Fortnite.GG import.")
            .to_string();
        return raika_error_embed("Fortnite.GG Import Failed", description);
    }
    let imported = body["imported_count"].as_u64().unwrap_or(0);
    let duplicates = body["duplicate_count"].as_u64().unwrap_or(0);
    let skipped = body["skipped_incompatible_count"].as_u64().unwrap_or(0);
    let new_rvn = body["profile_revision"].as_i64().unwrap_or(0);
    let source_used = body["source_used"].as_str().unwrap_or("unknown");
    let mut lines = vec![
        format!("**Account:** `{account_id}`"),
        format!("**Source:** `{source_used}`"),
        format!("**Imported:** `{imported}`"),
        format!("**Duplicates skipped:** `{duplicates}`"),
        format!("**Incompatible skipped:** `{skipped}`"),
        format!("**New RVN:** `{new_rvn}`"),
    ];
    let mut categories: Vec<(String, u64)> = body["category_breakdown"]
        .as_object()
        .map(|map| {
            map.iter()
                .map(|(k, v)| (k.clone(), v.as_u64().unwrap_or(0)))
                .collect()
        })
        .unwrap_or_default();
    categories.sort_by(|a, b| a.0.cmp(&b.0));
    if !categories.is_empty() {
        let breakdown = categories
            .into_iter()
            .map(|(category, count)| format!("• **{category}:** `{count}`"))
            .collect::<Vec<_>>()
            .join("\n");
        lines.push(format!("**Category breakdown:**\n{breakdown}"));
    }
    let title = if imported == 0 {
        "Fortnite.GG Import Complete — No New Items"
    } else {
        "Fortnite.GG Import Complete"
    };
    let color = if imported == 0 { COLOR_GOLD } else { COLOR_GREEN };
    (raika_embed(title, lines.join("\n"), color), None)
}

async fn handle_fngg_export_interaction(
    client: &Client,
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
    cb_url: &str,
) {
    let _ = client
        .post(cb_url)
        .json(&json!({"type": 5, "data": {"flags": 64}}))
        .send()
        .await;
    let id = data["id"].as_str().unwrap_or("");
    let token = data["token"].as_str().unwrap_or("");
    let app_id = data["application_id"].as_str().unwrap_or("");
    if id.is_empty() || token.is_empty() || app_id.is_empty() {
        return;
    }
    let patch_url = format!("{DISCORD_API_BASE}/webhooks/{app_id}/{token}/messages/@original");
    let account_id = match resolve_connector_target_account(cfg, data, options, "account") {
        Ok(id) => id,
        Err((embed, _)) => {
            let _ = client
                .patch(&patch_url)
                .json(&json!({ "embeds": [embed] }))
                .send()
                .await;
            return;
        }
    };
    let backend_url = format!(
        "http://{}/api/project/accounts/{}/connectors/fngg/export",
        cfg.admin_addr(),
        account_id
    );
    let response = match with_admin_secret(client.get(&backend_url).timeout(Duration::from_secs(25))).send().await {
        Ok(r) => r,
        Err(_) => {
            let _ = client
                .patch(&patch_url)
                .json(&json!({ "embeds": [raika_embed(
                    "Fortnite.GG Export — Backend Offline",
                    "Start `ProjectR-Backend` and try again. The Discord bot never reads profiles directly.",
                    COLOR_GOLD
                )] }))
                .send()
                .await;
            return;
        }
    };
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or_else(|_| {
        let snippet: String = text.trim().chars().take(500).collect();
        json!({ "error": if snippet.is_empty() { format!("Backend returned HTTP {status}") } else { snippet } })
    });
    if !status.is_success() {
        let embed = raika_embed(
            "Fortnite.GG Export Failed",
            body["error"].as_str().unwrap_or("The backend rejected the Fortnite.GG export."),
            COLOR_RED,
        );
        let _ = client
            .patch(&patch_url)
            .json(&json!({ "embeds": [embed] }))
            .send()
            .await;
        return;
    }
    let ids: Vec<String> = body["fngg_ids"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
                .collect()
        })
        .unwrap_or_default();
    let mut id_text = if ids.is_empty() {
        "No exportable Fortnite.GG cosmetics found.".to_string()
    } else {
        ids.join(", ")
    };
    if id_text.len() > 3500 {
        id_text.truncate(3500);
        id_text.push_str("…");
    }
    let filename = format!("fngg-export-{}.json", sanitize_raika_account_id(&account_id).unwrap_or_else(|| "locker".to_string()));
    let file_contents = serde_json::to_string_pretty(&body["shareable_json"]).unwrap_or_else(|_| body.to_string());
    let description = format!(
        "**Account:** `{account_id}`\n**Cosmetics exported:** `{}`\n**Fortnite.GG IDs:**\n`{}`\n\nAttached: `{filename}`",
        body["cosmetic_count"].as_u64().unwrap_or(ids.len() as u64),
        id_text
    );
    let payload = json!({
        "embeds": [{
            "title": "Fortnite.GG Export Complete",
            "description": description,
            "color": COLOR_GREEN,
            "footer": { "text": "Generated by Project R • Fortnite.GG Locker Sync" }
        }],
        "attachments": [{ "id": 0, "filename": filename }]
    });
    let part = reqwest::multipart::Part::bytes(file_contents.into_bytes())
        .file_name(filename.clone())
        .mime_str("application/json")
        .unwrap_or_else(|_| reqwest::multipart::Part::bytes(Vec::new()));
    let form = reqwest::multipart::Form::new()
        .text("payload_json", payload.to_string())
        .part("files[0]", part);
    let _ = client.patch(&patch_url).multipart(form).send().await;
}

async fn handle_locker_image_interaction(
    client: &Client,
    cfg: &ProjectRConfig,
    data: &Value,
    options: &[Value],
    cb_url: &str,
) {
    let _ = client
        .post(cb_url)
        .json(&json!({ "type": 5 }))
        .send()
        .await;
    let id = data["id"].as_str().unwrap_or("");
    let token = data["token"].as_str().unwrap_or("");
    let app_id = data["application_id"].as_str().unwrap_or("");
    if id.is_empty() || token.is_empty() || app_id.is_empty() {
        return;
    }
    let patch_url = format!("{DISCORD_API_BASE}/webhooks/{app_id}/{token}/messages/@original");
    let vault = load_or_init_portal_vault(cfg);
    let fallback_account = vault["accountId"].as_str().unwrap_or("").trim().to_string();
    let requested_user = opt_str(options, "user")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let account_id = match requested_user {
        Some(user)
            if !user.is_empty()
                && user.len() <= 64
                && user
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')) =>
        {
            user.to_string()
        }
        _ => fallback_account,
    };
    if account_id.is_empty() {
        let _ = client
            .patch(&patch_url)
            .json(&json!({ "embeds": [raika_embed(
                "Locker Card — No Account",
                "No linked account ID was found. Pass `user` with a Project R account ID or link your account in the portal.",
                COLOR_RED
            )] }))
            .send()
            .await;
        return;
    }
    let category = opt_str(options, "category").unwrap_or("all").trim();
    let sort_raw = opt_str(options, "sort").unwrap_or("rarity_desc").trim().to_ascii_lowercase();
    let sort_by = match sort_raw.as_str() {
        "season" | "season_asc" => "season_asc",
        "alphabetical" | "alpha" | "name" => "alphabetical",
        _ => "rarity_desc",
    };
    let backend_url = format!(
        "http://{}/api/project/accounts/{}/locker-image?category={}&sort_by={}",
        cfg.admin_addr(),
        account_id,
        category,
        sort_by
    );
    let response = match with_admin_secret(client.get(&backend_url).timeout(Duration::from_secs(45))).send().await {
        Ok(r) => r,
        Err(_) => {
            let _ = client
                .patch(&patch_url)
                .json(&json!({ "embeds": [raika_embed(
                    "Locker Card — Backend Offline",
                    "Start `ProjectR-Backend` and try again. The PNG is rendered only from the native Project R athena profile.",
                    COLOR_GOLD
                )] }))
                .send()
                .await;
            return;
        }
    };
    let status = response.status();
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        let error = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v["error"].as_str().map(str::to_string))
            .unwrap_or_else(|| format!("Backend returned HTTP {status}"));
        let _ = client
            .patch(&patch_url)
            .json(&json!({ "embeds": [raika_embed("Locker Card Error", error, COLOR_RED)] }))
            .send()
            .await;
        return;
    }
    let bytes = match response.bytes().await {
        Ok(b) => b.to_vec(),
        Err(_) => {
            let _ = client
                .patch(&patch_url)
                .json(&json!({ "embeds": [raika_embed("Locker Card Error", "Could not read the PNG response from the backend.", COLOR_RED)] }))
                .send()
                .await;
            return;
        }
    };
    if bytes.len() < 8 || bytes[..8] != [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] {
        let _ = client
            .patch(&patch_url)
            .json(&json!({ "embeds": [raika_embed("Locker Card Error", "Backend did not return a valid PNG.", COLOR_RED)] }))
            .send()
            .await;
        return;
    }
    let filename = "locker.png";
    let payload = json!({
        "embeds": [{
            "title": "Project R Locker Card",
            "description": format!("**Account:** `{account_id}` • **Category:** `{}` • **Sort:** `{sort_by}`", category.to_ascii_lowercase()),
            "color": 0xF5C542,
            "image": { "url": "attachment://locker.png" },
            "footer": { "text": "Generated by Project R • Native athena profile" }
        }],
        "attachments": [{ "id": 0, "filename": filename }]
    });
    let part = reqwest::multipart::Part::bytes(bytes).file_name(filename);
    let form = reqwest::multipart::Form::new()
        .text("payload_json", payload.to_string())
        .part("files[0]", part);
    let _ = client.patch(&patch_url).multipart(form).send().await;
}

async fn run_discord_gateway_loop(
    token: String,
    cfg: ProjectRConfig,
    shared: Arc<Mutex<BotRuntimeState>>,
) {
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| Client::new());

    match register_discord_slash_commands(&client, &token, &cfg).await {
        Ok(count) => {
            println!("[ProjectR-Bot] Registered {count} Discord slash commands.");
            if let Ok(mut g) = shared.lock() {
                g.registered_commands = count;
            }
        }
        Err(e) => {
            eprintln!("[ProjectR-Bot] {e}");
        }
    }

    loop {
        let ws_res = tokio_tungstenite::connect_async(DISCORD_GATEWAY_URL).await;
        let Ok((ws_stream, _)) = ws_res else {
            eprintln!("[ProjectR-Bot] Gateway connect retry in 5s...");
            if let Ok(mut g) = shared.lock() {
                g.discord_gateway_online = false;
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
            continue;
        };

        let (mut write, mut read) = ws_stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        let writer_task = tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if write.send(Message::Text(msg)).await.is_err() {
                    break;
                }
            }
        });

        let mut heartbeat_handle: Option<tokio::task::JoinHandle<()>> = None;
        let last_seq = Arc::new(Mutex::new(None::<u64>));

        while let Some(inbound) = read.next().await {
            let Ok(Message::Text(raw)) = inbound else {
                if matches!(inbound, Ok(Message::Close(_)) | Err(_)) {
                    break;
                }
                continue;
            };
            let Ok(payload) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if let Some(seq) = payload["s"].as_u64() {
                if let Ok(mut g) = last_seq.lock() {
                    *g = Some(seq);
                }
            }
            let op = payload["op"].as_u64().unwrap_or(99);
            match op {
                10 => {
                    let interval_ms = payload["d"]["heartbeat_interval"].as_u64().unwrap_or(41250);
                    if let Some(h) = heartbeat_handle.take() {
                        h.abort();
                    }
                    let hb_tx = tx.clone();
                    let hb_seq = last_seq.clone();
                    heartbeat_handle = Some(tokio::spawn(async move {
                        let mut ticker = tokio::time::interval(Duration::from_millis(interval_ms));
                        ticker.tick().await;
                        loop {
                            ticker.tick().await;
                            let seq_val = hb_seq.lock().ok().and_then(|g| *g);
                            let hb = json!({ "op": 1, "d": seq_val }).to_string();
                            if hb_tx.send(hb).is_err() {
                                break;
                            }
                        }
                    }));

                    let identify = json!({
                        "op": 2,
                        "d": {
                            "token": token.as_str(),
                            "intents": 0,
                            "properties": {
                                "os": "windows",
                                "browser": "projectr-bot",
                                "device": "projectr-bot"
                            },
                            "presence": {
                                "status": "online",
                                "afk": false,
                                "activities": [{
                                    "name": format!("Project R (v{})", cfg.project.build_version),
                                    "type": 0
                                }]
                            }
                        }
                    })
                    .to_string();
                    let _ = tx.send(identify);
                }
                1 => {
                    let seq_val = last_seq.lock().ok().and_then(|g| *g);
                    let _ = tx.send(json!({ "op": 1, "d": seq_val }).to_string());
                }
                7 | 9 => break,
                0 => {
                    let event_name = payload["t"].as_str().unwrap_or("");
                    if event_name == "READY" {
                        if let Ok(mut g) = shared.lock() {
                            g.discord_gateway_online = true;
                        }
                        println!("[ProjectR-Bot] Discord Bot Gateway connected and ONLINE.");
                    } else if event_name == "INTERACTION_CREATE" {
                        let data = payload["d"].clone();
                        if data["type"].as_u64() == Some(2) {
                            let rest_client = client.clone();
                            let cfg_clone = cfg.clone();
                            tokio::spawn(async move {
                                let id = data["id"].as_str().unwrap_or("");
                                let token_str = data["token"].as_str().unwrap_or("");
                                let app_id = data["application_id"].as_str().unwrap_or("");
                                let cmd_name = data["data"]["name"].as_str().unwrap_or("");
                                let options = data["data"]["options"]
                                    .as_array()
                                    .cloned()
                                    .unwrap_or_default();
                                let invoker = data["member"]["user"]["username"]
                                    .as_str()
                                    .or_else(|| data["user"]["username"].as_str())
                                    .unwrap_or("DiscordUser");

                                let cb_url = format!(
                                    "{DISCORD_API_BASE}/interactions/{id}/{token_str}/callback"
                                );

                                if is_mutating_admin_command(cmd_name, &options)
                                    && !is_authorized_admin(&data)
                                {
                                    let _ = rest_client
                                        .post(&cb_url)
                                        .json(&json!({
                                            "type": 4,
                                            "data": {
                                                "flags": 64,
                                                "embeds": [{
                                                    "title": "Permission Denied",
                                                    "description": format!("`/{cmd_name}` requires Discord Administrator permission, `DISCORD_OWNER_ID`, or membership in `PROJECTR_DEV_DISCORD_IDS`."),
                                                    "color": COLOR_RED
                                                }]
                                            }
                                        }))
                                        .send()
                                        .await;
                                    return;
                                }

                                if cmd_name == "import-raika" {
                                    handle_import_raika_interaction(
                                        &rest_client,
                                        &cfg_clone,
                                        &data,
                                        &options,
                                        &cb_url,
                                    )
                                    .await;
                                    return;
                                }

                                if cmd_name == "fngg-import" {
                                    handle_fngg_import_interaction(
                                        &rest_client,
                                        &cfg_clone,
                                        &data,
                                        &options,
                                        &cb_url,
                                    )
                                    .await;
                                    return;
                                }

                                if cmd_name == "fngg-export" {
                                    handle_fngg_export_interaction(
                                        &rest_client,
                                        &cfg_clone,
                                        &data,
                                        &options,
                                        &cb_url,
                                    )
                                    .await;
                                    return;
                                }

                                if cmd_name == "stw-exclusives" {
                                    let sub = options.first().cloned().unwrap_or(Value::Null);
                                    let sub_name = sub["name"].as_str().unwrap_or("list");
                                    let sub_opts = sub["options"].as_array().cloned().unwrap_or_default();
                                    let admin_base = cfg_clone.admin_addr();
                                    let http_base = cfg_clone.http_addr();

                                    let local_vault = load_or_init_portal_vault(&cfg_clone);
                                    let mut is_online_progression = local_vault["progressionMode"]
                                        .as_str()
                                        .map(|m| m.eq_ignore_ascii_case("progression"))
                                        .unwrap_or(false);
                                    if let Ok(vr) = rest_client
                                        .get(format!("{admin_base}/api/projectr/admin/vault"))
                                        .send()
                                        .await
                                    {
                                        if vr.status().is_success() {
                                            if let Ok(vj) = vr.json::<Value>().await {
                                                if let Some(pm) = vj["progression_mode"].as_str() {
                                                    is_online_progression = pm.eq_ignore_ascii_case("progression");
                                                }
                                            }
                                        }
                                    }

                                    if (sub_name == "grant"
                                        || sub_name == "max"
                                        || sub_name == "max-inventory"
                                        || sub_name == "drop-pack")
                                        && is_online_progression
                                        && !is_authorized_stw_mod_or_admin(&data)
                                    {
                                        let _ = rest_client
                                            .post(&cb_url)
                                            .json(&json!({
                                                "type": 4,
                                                "data": {
                                                    "flags": 64,
                                                    "embeds": [{
                                                        "title": "Permission Denied (Online Progression)",
                                                        "description": "Only server admins/moderators (`ADMINISTRATOR`, `MANAGE_GUILD`, `MODERATE_MEMBERS`) can grant Founder/exclusive STW bundles on Online Progression profiles. Any user can test them in Offline / Sandbox mode.",
                                                        "color": COLOR_RED
                                                    }]
                                                }
                                            }))
                                            .send()
                                            .await;
                                        return;
                                    }

                                    let _ = rest_client
                                        .post(&cb_url)
                                        .json(&json!({ "type": 5 }))
                                        .send()
                                        .await;

                                    let patch_url = format!(
                                        "{DISCORD_API_BASE}/webhooks/{app_id}/{token_str}/messages/@original"
                                    );

                                    let send_err = |msg: String| {
                                        let rc = rest_client.clone();
                                        let pu = patch_url.clone();
                                        async move {
                                            let _ = rc
                                                .patch(&pu)
                                                .json(&json!({
                                                    "embeds": [{
                                                        "title": "STW Exclusives Error",
                                                        "description": msg,
                                                        "color": COLOR_RED
                                                    }]
                                                }))
                                                .send()
                                                .await;
                                        }
                                    };

                                    match sub_name {
                                        "inspect" => {
                                            let item_id = opt_str(&sub_opts, "item_id").unwrap_or("").trim();
                                            let url = format!("{http_base}/api/projectr/stw/exclusives/inspect/{}", item_id.replace(' ', "%20"));
                                            match rest_client.get(&url).send().await {
                                                Ok(r) if r.status().is_success() => {
                                                    let body: Value = r.json().await.unwrap_or_default();
                                                    if let Ok(item) = serde_json::from_value::<locker_image::StwShowcaseItem>(body["item"].clone()) {
                                                        let tid = body["item"]["templateId"].as_str().unwrap_or("");
                                                        let wid = body["item"]["weaponId"].as_str().unwrap_or("-");
                                                        let src = body["item"]["editionOrSource"].as_str().unwrap_or("");
                                                        let prof = body["item"]["targetProfile"].as_str().unwrap_or("campaign");
                                                        match locker_image::render_stw_exclusives_showcase_card(&rest_client, &item.name, &[item.clone()]).await {
                                                            Ok((bytes, filename, _)) => {
                                                                let payload = json!({
                                                                    "embeds": [{
                                                                        "title": format!("STW Exclusive Inspect — {}", item.name),
                                                                        "description": format!("**Template:** `{tid}`\n**Weapon ID:** `{wid}`\n**Source:** `{src}` | **Profile:** `{prof}`\n**Evolution:** `Copper T1 -> Brightcore/Sunbeam PL 130 / Supercharged 144`"),
                                                                        "color": COLOR_GOLD,
                                                                        "image": { "url": format!("attachment://{filename}") }
                                                                    }],
                                                                    "attachments": [{ "id": 0, "filename": filename }]
                                                                });
                                                                let part = reqwest::multipart::Part::bytes(bytes).file_name(filename);
                                                                let form = reqwest::multipart::Form::new().text("payload_json", payload.to_string()).part("files[0]", part);
                                                                let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                            }
                                                            Err(e) => send_err(e).await,
                                                        }
                                                    } else {
                                                        send_err(format!("Failed parsing inspect payload for `{item_id}`.")).await;
                                                    }
                                                }
                                                Ok(r) => {
                                                    let txt = r.text().await.unwrap_or_default();
                                                    send_err(format!("Item `{item_id}` not found or blocked by filter: {txt}")).await;
                                                }
                                                Err(e) => send_err(format!("Backend offline: {e}")).await,
                                            }
                                        }
                                        "grant" => {
                                            let target_user = opt_str(&sub_opts, "user").unwrap_or("ProjectR_OfflineUser");
                                            let bundle = opt_str(&sub_opts, "bundle").unwrap_or("founders_ultimate");
                                            let grant_url = format!("{http_base}/fortnite/api/game/v2/profile/{target_user}/dedicated_server/GrantStwExclusiveBundle");
                                            let req = with_admin_secret(rest_client.post(&grant_url)).json(&json!({
                                                "bundle": bundle,
                                                "requested_by": invoker
                                            }));
                                            match req.send().await {
                                                Ok(r) if r.status().is_success() => {
                                                    let body: Value = r.json().await.unwrap_or_default();
                                                    let cat_filter = match bundle {
                                                        "founders_ultimate" | "founders_limited" => "founders",
                                                        "platform_ps_xbox" | "battle_breakers" => "platform_promo",
                                                        "starter_packs_all" => "starter_packs",
                                                        _ => "event_mythics",
                                                    };
                                                    let list_resp: Value = match rest_client
                                                        .get(format!("{http_base}/api/projectr/stw/exclusives?category={cat_filter}"))
                                                        .send()
                                                        .await
                                                    {
                                                        Ok(lr) => lr.json().await.unwrap_or_default(),
                                                        Err(_) => Value::Null,
                                                    };
                                                    let items: Vec<locker_image::StwShowcaseItem> = serde_json::from_value(list_resp["items"].clone()).unwrap_or_default();
                                                    let added = body["result"]["grantedCount"].as_u64().unwrap_or(items.len() as u64);
                                                    let skipped = body["result"]["skippedDuplicates"].as_u64().unwrap_or(0);
                                                    match locker_image::render_stw_exclusives_showcase_card(&rest_client, bundle, &items).await {
                                                        Ok((bytes, filename, shown)) => {
                                                            let payload = json!({
                                                                "embeds": [{
                                                                    "title": format!("STW Bundle Granted — {bundle}"),
                                                                    "description": format!("**Account:** `{target_user}` | **Newly Granted:** `{added}` | **Duplicates Skipped:** `{skipped}` | **Shown:** `{shown}`\n**Evolution:** Starts Copper T1 -> Brightcore/Sunbeam PL 130 / Supercharged PL 144."),
                                                                    "color": COLOR_GREEN,
                                                                    "image": { "url": format!("attachment://{filename}") }
                                                                }],
                                                                "attachments": [{ "id": 0, "filename": filename }]
                                                            });
                                                            let part = reqwest::multipart::Part::bytes(bytes).file_name(filename);
                                                            let form = reqwest::multipart::Form::new().text("payload_json", payload.to_string()).part("files[0]", part);
                                                            let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                        }
                                                        Err(e) => send_err(e).await,
                                                    }
                                                }
                                                Ok(r) => {
                                                    let txt = r.text().await.unwrap_or_default();
                                                    send_err(format!("Grant failed: {txt}")).await;
                                                }
                                                Err(e) => send_err(format!("Backend offline: {e}")).await,
                                            }
                                        }
                                        "max" => {
                                            let include_modded = opt_bool(&sub_opts, "include_modded").unwrap_or(!is_online_progression);
                                            let max_url = format!("{http_base}/api/projectr/stw/max_sandbox");
                                            match with_admin_secret(rest_client.post(&max_url))
                                                .json(&json!({ "includeModdedSandbox": include_modded }))
                                                .send()
                                                .await
                                            {
                                                Ok(r) if r.status().is_success() => {
                                                    let body: Value = r.json().await.unwrap_or_default();
                                                    let list_resp: Value = match rest_client
                                                        .get(format!("{http_base}/api/projectr/stw/exclusives"))
                                                        .send()
                                                        .await
                                                    {
                                                        Ok(lr) => lr.json().await.unwrap_or_default(),
                                                        Err(_) => Value::Null,
                                                    };
                                                    let items: Vec<locker_image::StwShowcaseItem> = serde_json::from_value(list_resp["items"].clone()).unwrap_or_default();
                                                    let pl = body["powerLevel"].as_u64().unwrap_or(145);
                                                    let squads = body["squadCount"].as_u64().unwrap_or(8);
                                                    let mythics = body["mythicsCount"].as_u64().unwrap_or(5);
                                                    match locker_image::render_stw_exclusives_showcase_card(&rest_client, "max_sandbox", &items).await {
                                                        Ok((bytes, filename, _)) => {
                                                            let payload = json!({
                                                                "embeds": [{
                                                                    "title": "STW Maxed — All Mythics, Founders & PL 145 Squads",
                                                                    "description": format!("**Power Level:** `{pl}` | **Mythics:** `{mythics}/5` | **Survivor Squads:** `{squads} Squads (64 Survivors)`\n**Sandbox Modded:** `{}`", if include_modded { "Included (Offline/Sandbox only)" } else { "Excluded (Online Progression)" }),
                                                                    "color": COLOR_GOLD,
                                                                    "image": { "url": format!("attachment://{filename}") }
                                                                }],
                                                                "attachments": [{ "id": 0, "filename": filename }]
                                                            });
                                                            let part = reqwest::multipart::Part::bytes(bytes).file_name(filename);
                                                            let form = reqwest::multipart::Form::new().text("payload_json", payload.to_string()).part("files[0]", part);
                                                            let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                        }
                                                        Err(e) => send_err(e).await,
                                                    }
                                                }
                                                Ok(r) => {
                                                    let txt = r.text().await.unwrap_or_default();
                                                    send_err(format!("Max STW request rejected: {txt}")).await;
                                                }
                                                Err(e) => send_err(format!("Backend offline: {e}")).await,
                                            }
                                        }
                                        "max-inventory" => {
                                            let tier_mode = opt_str(&sub_opts, "tier").unwrap_or("auto_era_max");
                                            let perk_mode = opt_str(&sub_opts, "perks").unwrap_or("standard_godroll");
                                            let include_founders = opt_bool(&sub_opts, "founders").unwrap_or(true);
                                            let url = format!("{http_base}/api/projectr/stw/max-inventory");
                                            match with_admin_secret(rest_client.post(&url))
                                                .json(&json!({
                                                    "tierMode": tier_mode,
                                                    "perkMode": perk_mode,
                                                    "includeFounders": include_founders,
                                                    "fillBackpack": true,
                                                    "fillStorage": true
                                                }))
                                                .send()
                                                .await
                                            {
                                                Ok(r) if r.status().is_success() => {
                                                    let body: Value = r.json().await.unwrap_or_default();
                                                    let acc_id = body["accountId"].as_str().unwrap_or("ProjectR_OfflineUser");
                                                    let pl = body["powerLevel"].as_u64().unwrap_or(145);
                                                    let item_pl = body["itemPowerLevel"].as_u64().unwrap_or(144);
                                                    let bp = body["counts"]["backpackSlots"].as_u64().unwrap_or(0);
                                                    let bp_cap = body["counts"]["backpackCap"].as_u64().unwrap_or(240);
                                                    let st = body["counts"]["storageSlots"].as_u64().unwrap_or(0);
                                                    let st_cap = body["counts"]["storageCap"].as_u64().unwrap_or(160);
                                                    let card_url = format!("{http_base}/api/projectr/stw/summary-card/{acc_id}.png");
                                                    if let Ok(img_resp) = rest_client.get(&card_url).send().await {
                                                        if let Ok(bytes) = img_resp.bytes().await {
                                                            let filename = format!("stw_max_{acc_id}.png");
                                                            let payload = json!({
                                                                "embeds": [{
                                                                    "title": format!("STW Cross-Era Max — PL {pl} (Item PL {item_pl})"),
                                                                    "description": format!("**Tier:** `{tier_mode}` | **Perks:** `{perk_mode}`\n**Backpack:** `{bp}/{bp_cap}` | **Storage:** `{st}/{st_cap}`\n**Isolation:** Online Progression 403 locked • Zero TBD/dupes/pink-PH icons."),
                                                                    "color": COLOR_GOLD,
                                                                    "image": { "url": format!("attachment://{filename}") }
                                                                }],
                                                                "attachments": [{ "id": 0, "filename": filename }]
                                                            });
                                                            let part = reqwest::multipart::Part::bytes(bytes.to_vec()).file_name(filename);
                                                            let form = reqwest::multipart::Form::new().text("payload_json", payload.to_string()).part("files[0]", part);
                                                            let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                        } else {
                                                            send_err("Failed reading 1920x1080 STW summary PNG bytes.".to_string()).await;
                                                        }
                                                    } else {
                                                        send_err("Failed fetching 1920x1080 STW summary PNG card.".to_string()).await;
                                                    }
                                                }
                                                Ok(r) => {
                                                    let txt = r.text().await.unwrap_or_default();
                                                    send_err(format!("STW max-inventory rejected: {txt}")).await;
                                                }
                                                Err(e) => send_err(format!("Backend offline: {e}")).await,
                                            }
                                        }
                                        "drop-pack" => {
                                            let preset = opt_str(&sub_opts, "preset").unwrap_or("all");
                                            let url = format!("{http_base}/api/projectr/stw/drop-pack");
                                            match with_admin_secret(rest_client.post(&url))
                                                .json(&json!({ "preset": preset }))
                                                .send()
                                                .await
                                            {
                                                Ok(r) if r.status().is_success() => {
                                                    let body: Value = r.json().await.unwrap_or_default();
                                                    let bp = body["backpackSlots"].as_u64().unwrap_or(0);
                                                    let bp_cap = body["backpackCap"].as_u64().unwrap_or(240);
                                                    let card_url = format!("{http_base}/api/projectr/stw/summary-card/ProjectR_OfflineUser.png");
                                                    if let Ok(img_resp) = rest_client.get(&card_url).send().await {
                                                        if let Ok(bytes) = img_resp.bytes().await {
                                                            let filename = format!("stw_drop_{preset}.png");
                                                            let payload = json!({
                                                                "embeds": [{
                                                                    "title": format!("STW Drop Pack Filled — {}", preset.to_uppercase()),
                                                                    "description": format!("**Backpack Slots:** `{bp}/{bp_cap}` (`theater0`)"),
                                                                    "color": COLOR_GREEN,
                                                                    "image": { "url": format!("attachment://{filename}") }
                                                                }],
                                                                "attachments": [{ "id": 0, "filename": filename }]
                                                            });
                                                            let part = reqwest::multipart::Part::bytes(bytes.to_vec()).file_name(filename);
                                                            let form = reqwest::multipart::Form::new().text("payload_json", payload.to_string()).part("files[0]", part);
                                                            let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                        }
                                                    }
                                                }
                                                Ok(r) => {
                                                    let txt = r.text().await.unwrap_or_default();
                                                    send_err(format!("STW drop-pack rejected: {txt}")).await;
                                                }
                                                Err(e) => send_err(format!("Backend offline: {e}")).await,
                                            }
                                        }
                                        _ => {
                                            let cat = opt_str(&sub_opts, "category").unwrap_or("");
                                            let list_url = if cat.is_empty() {
                                                format!("{http_base}/api/projectr/stw/exclusives")
                                            } else {
                                                format!("{http_base}/api/projectr/stw/exclusives?category={cat}")
                                            };
                                            match rest_client.get(&list_url).send().await {
                                                Ok(r) if r.status().is_success() => {
                                                    let body: Value = r.json().await.unwrap_or_default();
                                                    let items: Vec<locker_image::StwShowcaseItem> = serde_json::from_value(body["items"].clone()).unwrap_or_default();
                                                    let total = items.len();
                                                    let preview: String = items
                                                        .iter()
                                                        .take(12)
                                                        .map(|i| format!("• **{}** (`{}`)", i.name, i.template_id))
                                                        .collect::<Vec<_>>()
                                                        .join("\n");
                                                    match locker_image::render_stw_exclusives_showcase_card(&rest_client, if cat.is_empty() { "all" } else { cat }, &items).await {
                                                        Ok((bytes, filename, _)) => {
                                                            let payload = json!({
                                                                "embeds": [{
                                                                    "title": format!("Save the World Rare & Exclusive Catalog ({total} verified items)"),
                                                                    "description": format!("{preview}\n*Zero `DevOnly` / unreleased assets included.*"),
                                                                    "color": COLOR_BLUE,
                                                                    "image": { "url": format!("attachment://{filename}") }
                                                                }],
                                                                "attachments": [{ "id": 0, "filename": filename }]
                                                            });
                                                            let part = reqwest::multipart::Part::bytes(bytes).file_name(filename);
                                                            let form = reqwest::multipart::Form::new().text("payload_json", payload.to_string()).part("files[0]", part);
                                                            let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                        }
                                                        Err(e) => send_err(e).await,
                                                    }
                                                }
                                                Ok(r) => {
                                                    let txt = r.text().await.unwrap_or_default();
                                                    send_err(format!("Catalog list error: {txt}")).await;
                                                }
                                                Err(e) => send_err(format!("Backend offline: {e}")).await,
                                            }
                                        }
                                    }
                                    return;
                                }

                                if cmd_name == "locker"
                                    && opt_str(&options, "mode").is_none()
                                    && opt_str(&options, "source").is_none()
                                    && opt_str(&options, "target").is_none()
                                    && opt_str(&options, "theme").is_none()
                                    && opt_str(&options, "season").is_none()
                                    && !options
                                        .iter()
                                        .any(|o| o["name"] == "exclusives_only" && o["value"].as_bool() == Some(true))
                                {
                                    handle_locker_image_interaction(
                                        &rest_client,
                                        &cfg_clone,
                                        &data,
                                        &options,
                                        &cb_url,
                                    )
                                    .await;
                                    return;
                                }

                                if cmd_name == "locker" && opt_str(&options, "mode").is_none() {
                                    let _ = rest_client
                                        .post(&cb_url)
                                        .json(&json!({ "type": 5 }))
                                        .send()
                                        .await;

                                    let index = locker_image::load_or_fetch_metadata_index(&rest_client).await;
                                    let source = opt_str(&options, "source").unwrap_or("account");
                                    let target = opt_str(&options, "target").unwrap_or("");
                                    let user_override = opt_str(&options, "user").map(str::trim).filter(|s| !s.is_empty());
                                    let season_opt = opt_str(&options, "season").map(str::trim).filter(|s| !s.is_empty());
                                    let theme_raw = opt_str(&options, "theme").unwrap_or("ak47");
                                    let patch_url = format!(
                                        "{DISCORD_API_BASE}/webhooks/{app_id}/{token_str}/messages/@original"
                                    );

                                    if theme_raw == "ak47_square" || source == "equipped" {
                                        let v = load_or_init_portal_vault(&cfg_clone);
                                        let slots = extract_equipped_loadout_slots(&v);
                                        let dname = user_override
                                            .or_else(|| v["displayName"].as_str())
                                            .unwrap_or("ProjectRPlayer");
                                        let lvl = v["battlePassLevel"].as_u64().unwrap_or(1) as u32;
                                        match locker_image::render_ak47_square_card(
                                            &rest_client,
                                            dname,
                                            lvl,
                                            &slots,
                                            &index,
                                        )
                                        .await
                                        {
                                            Ok(out) => {
                                                let payload = json!({
                                                    "embeds": [{
                                                        "title": format!("{} — Equipped Loadout (1:1)", out.display_name),
                                                        "description": format!(
                                                            "**Items Equipped:** `{}` | **Value:** `{} V-Bucks` | **Exclusives:** `{}`",
                                                            out.total_items, out.total_value_vbucks, out.exclusives_count
                                                        ),
                                                        "color": 0xF5C542,
                                                        "image": { "url": format!("attachment://{}", out.filename) },
                                                        "footer": { "text": "Generated by Project R • AK47 1080×1080 Official PNGs" }
                                                    }],
                                                    "attachments": [{ "id": 0, "filename": out.filename }]
                                                });
                                                let part = reqwest::multipart::Part::bytes(out.bytes)
                                                    .file_name(out.filename.clone());
                                                let form = reqwest::multipart::Form::new()
                                                    .text("payload_json", payload.to_string())
                                                    .part("files[0]", part);
                                                let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                            }
                                            Err(e) => {
                                                let _ = rest_client
                                                    .patch(&patch_url)
                                                    .json(&json!({ "embeds": [{ "title": "Loadout Card Error", "description": e, "color": COLOR_RED }] }))
                                                    .send()
                                                    .await;
                                            }
                                        }
                                        return;
                                    }

                                    let theme = if theme_raw == "fortnite_gg" {
                                        locker_image::LockerTheme::FortniteGg
                                    } else {
                                        locker_image::LockerTheme::Ak47
                                    };
                                    let sort = match opt_str(&options, "sort") {
                                        Some("price") => locker_image::LockerSort::Price,
                                        Some("season") => locker_image::LockerSort::Season,
                                        Some("alphabetical") => locker_image::LockerSort::Alphabetical,
                                        _ => locker_image::LockerSort::Rarity,
                                    };
                                    let exclusives_only = options
                                        .iter()
                                        .find(|o| o["name"] == "exclusives_only")
                                        .and_then(|o| o["value"].as_bool())
                                        .unwrap_or(false);
                                    let category = options
                                        .iter()
                                        .find(|o| o["name"] == "category")
                                        .and_then(|o| o["value"].as_str())
                                        .unwrap_or("all");

                                    let loaded: Result<(String, u32, Vec<locker_image::LockerRenderEntry>), String> =
                                        match source {
                                            "fortnite_gg" => locker_image::parse_fortnite_gg_locker(&rest_client, target, &index)
                                                .await
                                                .map(|(n, e)| (n, 1, e)),
                                            "athena_json" | "athena" if !target.trim().is_empty() => {
                                                let trimmed = target.trim();
                                                if trimmed.starts_with('{') {
                                                    locker_image::parse_athena_profile_json(trimmed, &index)
                                                } else {
                                                    std::fs::read_to_string(trimmed)
                                                        .map_err(|e| format!("Could not read {trimmed}: {e}"))
                                                        .and_then(|txt| locker_image::parse_athena_profile_json(&txt, &index))
                                                }
                                            }
                                            "athena_json" | "athena" => {
                                                let default_athena = "ProjectR_Data/athena.json";
                                                if let Ok(txt) = std::fs::read_to_string(default_athena) {
                                                    locker_image::parse_athena_profile_json(&txt, &index)
                                                } else {
                                                    Ok(load_portal_vault_entries(&cfg_clone, &index))
                                                }
                                            }
                                            _ => Ok(load_portal_vault_entries(&cfg_clone, &index)),
                                        };

                                    match loaded {
                                        Ok((mut dname, lvl, mut entries)) => {
                                            if let Some(u) = user_override {
                                                dname = u.to_string();
                                            }
                                            if exclusives_only {
                                                entries.retain(|e| e.meta.exclusive);
                                            } else {
                                                match category {
                                                    "outfits" => entries.retain(|e| e.meta.category == "Outfits"),
                                                    "back_blings" => entries.retain(|e| e.meta.category == "Back Blings"),
                                                    "pickaxes" => entries.retain(|e| e.meta.category == "Pickaxes"),
                                                    "gliders" => entries.retain(|e| e.meta.category == "Gliders"),
                                                    "emotes" => entries.retain(|e| e.meta.category == "Emotes"),
                                                    "wraps" => entries.retain(|e| e.meta.category == "Wraps"),
                                                    "kicks" => entries.retain(|e| e.meta.category == "Kicks"),
                                                    "vehicles" => entries.retain(|e| e.meta.category == "Vehicles"),
                                                    "jam_tracks" => entries.retain(|e| e.meta.category == "Jam Tracks"),
                                                    "extras" => entries.retain(|e| e.meta.category == "Extras"),
                                                    "exclusives" => entries.retain(|e| e.meta.exclusive),
                                                    _ => {}
                                                }
                                            }
                                            match locker_image::render_ak47_collage(
                                                &rest_client,
                                                &dname,
                                                lvl,
                                                entries,
                                                theme,
                                                sort,
                                                season_opt,
                                            )
                                            .await
                                            {
                                                Ok(out) => {
                                                    let payload = json!({
                                                        "embeds": [{
                                                            "title": format!("{} — Locker Check", out.display_name),
                                                            "description": format!(
                                                                "**Locker Value:** `{} V-Bucks` | **Items Shown:** `{}` | **Exclusives:** `{}`",
                                                                out.total_value_vbucks, out.total_items, out.exclusives_count
                                                            ),
                                                            "color": 0xF5C542,
                                                            "image": { "url": format!("attachment://{}", out.filename) },
                                                            "footer": { "text": "Generated by Project R • Official Fortnite PNGs" }
                                                        }],
                                                        "attachments": [{ "id": 0, "filename": out.filename }]
                                                    });
                                                    let part = reqwest::multipart::Part::bytes(out.bytes)
                                                        .file_name(out.filename.clone());
                                                    let form = reqwest::multipart::Form::new()
                                                        .text("payload_json", payload.to_string())
                                                        .part("files[0]", part);
                                                    let _ = rest_client.patch(&patch_url).multipart(form).send().await;
                                                }
                                                Err(e) => {
                                                    let _ = rest_client
                                                        .patch(&patch_url)
                                                        .json(&json!({ "embeds": [{ "title": "Locker Render Error", "description": e, "color": COLOR_RED }] }))
                                                        .send()
                                                        .await;
                                                }
                                            }
                                        }
                                        Err(e) => {
                                            let _ = rest_client
                                                .patch(&patch_url)
                                                .json(&json!({ "embeds": [{ "title": "Locker Import Error", "description": e, "color": COLOR_RED }] }))
                                                .send()
                                                .await;
                                        }
                                    }
                                    return;
                                }

                                let reply = execute_slash_command(
                                    &rest_client,
                                    &cfg_clone,
                                    cmd_name,
                                    &options,
                                    invoker,
                                )
                                .await;

                                let mut embed = json!({
                                    "title": reply.title,
                                    "description": reply.description,
                                    "color": reply.color
                                });
                                if let Some(png_url) = reply.thumbnail_png.filter(|u| locker_image::is_allowed_png_url(u)) {
                                    embed["thumbnail"] = json!({ "url": png_url });
                                }

                                let mut data = json!({
                                    "embeds": [embed]
                                });
                                if let Some((label, url)) = reply.link_button {
                                    data["components"] = json!([{
                                        "type": 1,
                                        "components": [{
                                            "type": 2,
                                            "style": 5,
                                            "label": label,
                                            "url": url
                                        }]
                                    }]);
                                }

                                let _ = rest_client
                                    .post(&cb_url)
                                    .json(&json!({
                                        "type": 4,
                                        "data": data
                                    }))
                                    .send()
                                    .await;
                            });
                        }
                    }
                }
                _ => {}
            }
        }

        if let Some(h) = heartbeat_handle.take() {
            h.abort();
        }
        writer_task.abort();
        if let Ok(mut g) = shared.lock() {
            g.discord_gateway_online = false;
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version") {
        println!("ProjectR-Bot {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("Usage: ProjectR-Bot [--once] [--version] [--help]");
        return;
    }
    let once = args.iter().any(|a| a == "--once");

    let cfg = ProjectRConfig::load_or_default(Path::new("ProjectR.toml"));
    let http_addr = cfg.http_addr();
    let admin_addr = cfg.admin_addr();
    let start_ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let shared = Arc::new(Mutex::new(BotRuntimeState {
        backend_online: false,
        discord_ipc_connected: false,
        discord_gateway_online: false,
        active_version: cfg.project.build_version.clone(),
        vbucks: cfg.economy.starting_vbucks,
        progression_mode: "unlock_all".to_string(),
        registered_commands: 0,
    }));

    if !once {
        spawn_bot_status_server(cfg.discord.ipc_port, shared.clone());
    }

    println!(
        "[ProjectR-Bot] Discord Rich Presence & Bot Bridge started (127.0.0.1:{})",
        cfg.discord.ipc_port
    );

    if !once {
        let token_env = cfg.discord.bot_token_env.trim();
        if let Ok(bot_token) = std::env::var(if token_env.is_empty() {
            "DISCORD_BOT_TOKEN"
        } else {
            token_env
        }) {
            if !bot_token.trim().is_empty() {
                let gw_cfg = cfg.clone();
                let gw_shared = shared.clone();
                tokio::spawn(async move {
                    run_discord_gateway_loop(bot_token.trim().to_string(), gw_cfg, gw_shared).await;
                });
            }
        }
    }

    #[cfg(windows)]
    let mut ipc_client: Option<DiscordIpcClient> = if cfg.discord.enabled {
        DiscordIpcClient::connect(&cfg.discord.client_id)
    } else {
        None
    };

    loop {
        let health = http_get_json_sync(&http_addr, "/health");
        let vault = http_get_json_sync(&admin_addr, "/api/projectr/admin/vault");

        let active_ver = health
            .as_ref()
            .and_then(|v| v["version"].as_str())
            .unwrap_or(&cfg.project.build_version)
            .to_string();
        let vbucks = vault
            .as_ref()
            .and_then(|v| v["vbucks"].as_i64())
            .unwrap_or(cfg.economy.starting_vbucks);
        let mode = vault
            .as_ref()
            .and_then(|v| v["progression_mode"].as_str())
            .unwrap_or("unlock_all")
            .to_string();

        let details = format!("Offline Preservation • v{active_ver}");
        let state_text = if health.is_some() {
            format!("Lobby / Match • {vbucks} V-Bucks ({mode})")
        } else {
            "Standby — Waiting for Backend".to_string()
        };
        let payload = build_rich_presence_payload(&cfg, &state_text, &details, start_ts);

        #[cfg_attr(not(windows), allow(unused_mut))]
        let mut discord_ipc_ok = false;
        #[cfg(windows)]
        {
            if cfg.discord.enabled {
                if ipc_client.is_none() {
                    ipc_client = DiscordIpcClient::connect(&cfg.discord.client_id);
                }
                if let Some(ref mut client) = ipc_client {
                    discord_ipc_ok = client.set_activity(&payload);
                    if !discord_ipc_ok {
                        ipc_client = None;
                    }
                }
            }
        }
        #[cfg(not(windows))]
        {
            let _ = payload;
        }

        if let Ok(mut guard) = shared.lock() {
            guard.backend_online = health.is_some();
            guard.discord_ipc_connected = discord_ipc_ok;
            guard.active_version = active_ver;
            guard.vbucks = vbucks;
            guard.progression_mode = mode;
        }

        if once {
            println!(
                "[ProjectR-Bot] Backend={} | DiscordIPC={}",
                if health.is_some() { "online" } else { "offline" },
                if discord_ipc_ok { "connected" } else { "not_running" }
            );
            return;
        }

        tokio::time::sleep(Duration::from_secs(cfg.discord.presence_update_secs.max(5))).await;
    }
}
