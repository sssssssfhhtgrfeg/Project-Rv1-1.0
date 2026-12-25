use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevTrainerState {
    pub overlay_open: bool,
    pub active_outfit: String,
    pub golden_peely_percent: u8,
    pub scratched_8ball_percent: u8,
    pub god_mode: bool,
    pub fly_noclip: bool,
    pub speed_multiplier: f32,
    pub teleport_xyz: [f32; 3],
    pub bot_count: u32,
    pub storm_paused: bool,
    pub console_unlocked: bool,
    pub graphics_api: String,
    pub dynamic_aes_keys: BTreeMap<String, String>,
    pub spawn_queue: Vec<String>,
}

impl Default for DevTrainerState {
    fn default() -> Self {
        let mut keys = BTreeMap::new();
        keys.insert(
            "MAIN".to_string(),
            "0000000000000000000000000000000000000000000000000000000000000000".to_string(),
        );
        Self {
            overlay_open: false,
            active_outfit: "AthenaCharacter:CID_694_Athena_Commando_M_BananaAgent_Gold".to_string(),
            golden_peely_percent: 100,
            scratched_8ball_percent: 100,
            god_mode: false,
            fly_noclip: false,
            speed_multiplier: 1.0,
            teleport_xyz: [0.0, 0.0, 1000.0],
            bot_count: 99,
            storm_paused: false,
            console_unlocked: true,
            graphics_api: "DirectX 12 (Agility SDK / D3D12Core)".to_string(),
            dynamic_aes_keys: keys,
            spawn_queue: Vec::new(),
        }
    }
}

static TRAINER_STATE: OnceLock<Mutex<DevTrainerState>> = OnceLock::new();

pub fn state_lock() -> &'static Mutex<DevTrainerState> {
    TRAINER_STATE.get_or_init(|| Mutex::new(DevTrainerState::default()))
}

pub fn toggle_overlay() -> bool {
    if let Ok(mut guard) = state_lock().lock() {
        guard.overlay_open = !guard.overlay_open;
        return guard.overlay_open;
    }
    false
}

pub fn queue_spawn(item_id: &str) {
    if let Ok(mut guard) = state_lock().lock() {
        guard.spawn_queue.push(item_id.to_string());
    }
}

pub fn register_aes_key(guid: &str, key: &str) -> bool {
    if key.len() < 64 {
        return false;
    }
    if let Ok(mut guard) = state_lock().lock() {
        guard.dynamic_aes_keys.insert(guid.to_uppercase(), key.to_uppercase());
        return true;
    }
    false
}

pub fn unlock_uconsole() -> bool {
    if let Ok(mut guard) = state_lock().lock() {
        guard.console_unlocked = true;
        return true;
    }
    false
}

pub fn set_graphics_api(api_name: &str) {
    if let Ok(mut guard) = state_lock().lock() {
        guard.graphics_api = api_name.to_string();
    }
}

pub fn snapshot_json() -> String {
    if let Ok(guard) = state_lock().lock() {
        serde_json::to_string(&*guard).unwrap_or_else(|_| "{}".to_string())
    } else {
        "{}".to_string()
    }
}

#[cfg(windows)]
pub mod win {
    use super::{set_graphics_api, toggle_overlay, unlock_uconsole};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::thread;
    use std::time::Duration;
    use windows::Win32::System::LibraryLoader::GetModuleHandleA;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_F8, VK_INSERT, VK_OEM_3};

    static WATCHER_STOP: AtomicBool = AtomicBool::new(false);

    pub fn stop_hotkey_watcher() {
        WATCHER_STOP.store(true, Ordering::SeqCst);
    }

    pub fn detect_active_graphics_api() -> &'static str {
        unsafe {
            if !GetModuleHandleA(windows::core::s!("d3d12.dll")).is_err() {
                "DirectX 12"
            } else if !GetModuleHandleA(windows::core::s!("d3d11.dll")).is_err() {
                "DirectX 11 / Performance Mode"
            } else if !GetModuleHandleA(windows::core::s!("dxvk_d3d11.dll")).is_err() {
                "DXVK (Vulkan Translation Layer)"
            } else {
                "Unreal Engine Dynamic RHI"
            }
        }
    }

    pub fn spawn_hotkey_watcher() {
        WATCHER_STOP.store(false, Ordering::SeqCst);
        thread::spawn(|| {
            let detected = detect_active_graphics_api();
            set_graphics_api(detected);

            let mut prev_insert = false;
            let mut prev_f8 = false;
            let mut prev_tilde = false;

            while !WATCHER_STOP.load(Ordering::Relaxed) {
                unsafe {
                    let ins = (GetAsyncKeyState(VK_INSERT.0 as i32) as u16 & 0x8000) != 0;
                    let f8 = (GetAsyncKeyState(VK_F8.0 as i32) as u16 & 0x8000) != 0;
                    let tilde = (GetAsyncKeyState(VK_OEM_3.0 as i32) as u16 & 0x8000) != 0;

                    if (ins && !prev_insert) || (f8 && !prev_f8) {
                        let _ = toggle_overlay();
                    }
                    if tilde && !prev_tilde {
                        let _ = unlock_uconsole();
                    }

                    prev_insert = ins;
                    prev_f8 = f8;
                    prev_tilde = tilde;
                }
                thread::sleep(Duration::from_millis(35));
            }
        });
    }
}
