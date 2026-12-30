//! Jendela kecil yang selalu di atas, berisi halaman /sekarang milik server Karsa. Semua isinya dari server, jadi yang ada
//! di sini hanya bingkainya: alamat, posisi, ikon di sebelah jam, dan membuka link di browser.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    AppHandle, LogicalSize, Manager, PhysicalPosition, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

const LABEL: &str = "sekarang";
const PAGE: &str = "/sekarang";
const REMEMBERED: StateFlags = StateFlags::POSITION.union(StateFlags::SIZE);
const LOCAL: &str = if cfg!(windows) { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" };

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    /// Asal server Karsa, misalnya https://karsa.contoh.com. None = belum diisi.
    alamat: Option<String>,
    di_atas: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self { alamat: None, di_atas: true }
    }
}
struct Store {
    path: PathBuf,
    settings: Mutex<Settings>,
}
impl Store {
    fn open(path: PathBuf) -> Self {
        let settings = fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        Self { path, settings: Mutex::new(settings) }
    }
    fn read(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }
    fn change(&self, edit: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let mut settings = self.settings.lock().unwrap();
        edit(&mut settings);
        let text = serde_json::to_string_pretty(&*settings).map_err(|e| e.to_string())?;
        if let Some(folder) = self.path.parent() {
            fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        }
        fs::write(&self.path, text).map_err(|e| e.to_string())
    }
}

/// Hanya https, kecuali server di komputer ini sendiri: kata sandinya diketik di jendela ini.
fn origin_of(text: &str) -> Result<String, String> {
    let text = text.trim();
    let full = if text.contains("://") { text.to_string() } else { format!("https://{text}") };
    let url = Url::parse(&full).map_err(|_| "Alamatnya belum benar. Contoh: karsa.contoh.com")?;
    let host = url.host_str().unwrap_or_default();
    let here = host == "localhost" || host == "127.0.0.1" || host.ends_with(".localhost");
    if url.scheme() == "https" || (url.scheme() == "http" && here) {
        Ok(url.origin().ascii_serialization())
    } else {
        Err("Alamatnya harus diawali https://".into())
    }
}

#[derive(Serialize)]
struct Current {
    alamat: Option<String>,
    otomatis: bool,
}
#[tauri::command]
fn keadaan(app: AppHandle, store: State<Store>) -> Current {
    let alamat = store.read().alamat;
    // Baru dipasang: disarankan terbuka sendiri, karena gunanya mengingatkan.
    let otomatis = alamat.is_none() || app.autolaunch().is_enabled().unwrap_or(false);
    Current { alamat, otomatis }
}
/// Alamat yang diketik, dirapikan. Diperiksa di sini juga sebelum dicoba, supaya pesannya jelas.
#[tauri::command]
fn rapikan(alamat: String) -> Result<String, String> {
    origin_of(&alamat)
}
#[tauri::command]
fn simpan(app: AppHandle, store: State<Store>, alamat: String, otomatis: bool) -> Result<(), String> {
    let origin = origin_of(&alamat)?;
    store.change(|s| s.alamat = Some(origin))?;
    set_autostart(&app, otomatis);
    Ok(())
}
/// Buka halamannya di server yang sudah disimpan. Halaman itu hanya boleh menggeser, mengubah ukuran, dan menyembunyikan jendela ini.
#[tauri::command]
fn masuk(app: AppHandle, window: WebviewWindow, store: State<Store>) -> Result<(), String> {
    let origin = store.read().alamat.ok_or("Alamatnya belum diisi")?;
    let access = serde_json::json!({
        "identifier": "server",
        "windows": [LABEL],
        "local": false,
        "remote": { "urls": [format!("{origin}/*")] },
        "permissions": ["core:window:allow-start-dragging", "allow-ukuran", "allow-sembunyi"],
    });
    app.add_capability(access.to_string()).map_err(|e| e.to_string())?;
    let page = Url::parse(&format!("{origin}{PAGE}")).map_err(|e| e.to_string())?;
    window.navigate(page).map_err(|e| e.to_string())
}
/// Jendela yang ditaruh di dekat bawah atau kanan layar membesar ke arah tengah, supaya tepinya tidak keluar layar.
#[tauri::command]
fn ukuran(window: WebviewWindow, w: f64, h: f64) -> tauri::Result<()> {
    let size = LogicalSize::new(w.clamp(120.0, 640.0), h.clamp(40.0, 800.0)).to_physical::<i32>(window.scale_factor()?);
    let (old, at) = (window.outer_size()?.cast::<i32>(), window.outer_position()?);
    if size == old {
        return Ok(());
    }
    let mut next = at;
    if let Some(screen) = window.current_monitor()? {
        let middle = |start: i32, length: u32| start + length as i32 / 2;
        if at.x + old.width / 2 > middle(screen.position().x, screen.size().width) {
            next.x += old.width - size.width;
        }
        if at.y + old.height / 2 > middle(screen.position().y, screen.size().height) {
            next.y += old.height - size.height;
        }
    }
    window.set_size(size)?;
    if next != at {
        window.set_position(next)?;
    }
    Ok(())
}
#[tauri::command]
fn sembunyi(window: WebviewWindow) -> tauri::Result<()> {
    window.hide()
}

fn set_autostart(app: &AppHandle, on: bool) {
    let launcher = app.autolaunch();
    let _ = if on { launcher.enable() } else { launcher.disable() };
}
fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}
fn toggle(app: &AppHandle) {
    match app.get_webview_window(LABEL) {
        Some(window) if window.is_visible().unwrap_or(false) => drop(window.hide()),
        _ => show(app),
    }
}
/// Hanya link web yang dibuka di browser.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "https" | "http") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn build_window(app: &AppHandle, settings: &Settings) -> tauri::Result<WebviewWindow> {
    let (outside, inside) = (app.clone(), app.clone());
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Karsa")
        .inner_size(320.0, 96.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(cfg!(target_os = "macos"))
        .always_on_top(settings.di_atas)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focused(false)
        .on_new_window(move |url, _| {
            open_outside(&outside, &url);
            NewWindowResponse::Deny
        })
        .on_navigation(move |url| {
            let here = url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || url.scheme() == "about";
            let server = inside.state::<Store>().read().alamat;
            if here || (url.path() == PAGE && server == Some(url.origin().ascii_serialization())) {
                return true;
            }
            open_outside(&inside, url);
            false
        })
        .on_document_title_changed(|window, title| {
            if let Some(tray) = window.app_handle().tray_by_id(LABEL) {
                // Windows menolak keterangan yang lebih dari 127 huruf.
                let _ = tray.set_tooltip(Some(title.chars().take(100).collect::<String>()));
            }
        })
        .build()?;
    #[cfg(target_os = "macos")]
    above_fullscreen(&window)?;
    Ok(window)
}
/// Tetap terlihat di semua desktop, juga di atas aplikasi yang layar penuh.
#[cfg(target_os = "macos")]
fn above_fullscreen(window: &WebviewWindow) -> tauri::Result<()> {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior as Behavior};
    let pointer = window.ns_window()?.cast::<NSWindow>();
    // Aman: dipanggil dari utas utama saat menyiapkan aplikasi, dan jendelanya hidup selama aplikasinya jalan.
    let native = unsafe { &*pointer };
    native.setCollectionBehavior(Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary | Behavior::Stationary);
    Ok(())
}
/// Pertama kali dibuka: pojok kanan atas layar utama.
fn place_first(window: &WebviewWindow) -> tauri::Result<()> {
    if let Some(screen) = window.primary_monitor()? {
        let area = screen.work_area();
        let gap = (16.0 * screen.scale_factor()) as i32;
        let x = area.position.x + area.size.width as i32 - window.outer_size()?.width as i32 - gap;
        window.set_position(PhysicalPosition::new(x, area.position.y + gap))?;
    }
    Ok(())
}

fn build_tray(app: &AppHandle, settings: &Settings) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let top = CheckMenuItem::with_id(app, "atas", "Selalu di atas jendela lain", true, settings.di_atas, None::<&str>)?;
    let auto = CheckMenuItem::with_id(app, "otomatis", "Buka saat komputer nyala", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
    let line = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(
        app,
        &[&item("tampil", "Tampilkan atau sembunyikan")?, &item("web", "Buka Karsa di browser")?, &line()?, &top, &auto, &line()?, &item("alamat", "Ganti alamat Karsa…")?, &item("keluar", "Keluar")?],
    )?;
    let mut tray = TrayIconBuilder::with_id(LABEL)
        .tooltip("Karsa")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle(tray.app_handle());
            }
        })
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "tampil" => toggle(app),
            "web" => {
                if let Some(url) = app.state::<Store>().read().alamat.and_then(|a| Url::parse(&a).ok()) {
                    open_outside(app, &url);
                }
            }
            "atas" => {
                let on = top.is_checked().unwrap_or(true);
                let _ = app.state::<Store>().change(|s| s.di_atas = on);
                if let Some(window) = app.get_webview_window(LABEL) {
                    let _ = window.set_always_on_top(on);
                }
            }
            "otomatis" => set_autostart(app, auto.is_checked().unwrap_or(false)),
            "alamat" => {
                if let (Some(window), Ok(page)) = (app.get_webview_window(LABEL), Url::parse(&format!("{LOCAL}#ganti"))) {
                    let _ = window.navigate(page);
                }
                show(app);
            }
            "keluar" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(REMEMBERED).build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .invoke_handler(tauri::generate_handler![keadaan, rapikan, simpan, masuk, ukuran, sembunyi])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let folder = app.path().app_config_dir()?;
            let is_first = !folder.join(app.handle().filename()).exists();
            app.manage(Store::open(folder.join("pengaturan.json")));
            let settings = app.state::<Store>().read();
            let window = build_window(app.handle(), &settings)?;
            if is_first {
                place_first(&window)?;
            }
            build_tray(app.handle(), &settings)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Alt+F4 hanya menyembunyikan. Menutup sungguhan lewat menu ikonnya.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            // Komputer bisa dimatikan tanpa sempat memberi tahu, jadi posisinya disimpan setiap selesai dipakai.
            WindowEvent::Focused(false) => {
                let _ = window.app_handle().save_window_state(REMEMBERED);
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("Karsa tidak bisa dibuka")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::origin_of;

    #[test]
    fn alamat_dirapikan_jadi_asalnya() {
        assert_eq!(origin_of(" karsa.contoh.com ").unwrap(), "https://karsa.contoh.com");
        assert_eq!(origin_of("https://karsa.contoh.com/jadwal?tugas=1").unwrap(), "https://karsa.contoh.com");
        assert_eq!(origin_of("http://karsa.localhost:4477").unwrap(), "http://karsa.localhost:4477");
    }
    #[test]
    fn kata_sandi_tidak_pernah_lewat_http() {
        for text in ["http://karsa.contoh.com", "ftp://karsa.contoh.com", "http://localhost.contoh.com", "", "://"] {
            assert!(origin_of(text).is_err(), "{text}");
        }
    }
}
