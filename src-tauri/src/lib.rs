use std::fs;
use std::path::PathBuf;

fn get_cache_dir() -> Result<PathBuf, String> {
    let base_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));
    let cache_dir = base_dir.join("YaKaoBangData").join("cache");
    fs::create_dir_all(&cache_dir).map_err(|e| format!("Failed to create cache dir: {}", e))?;
    Ok(cache_dir)
}

fn sanitize_filename(filename: &str) -> Result<String, String> {
    let clean: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if clean.is_empty() || clean == "." || clean == ".." {
        return Err("Invalid filename".to_string());
    }
    Ok(clean)
}

#[tauri::command]
fn read_cache_file(filename: String) -> Result<Option<String>, String> {
    let safe_name = sanitize_filename(&filename)?;
    let path = get_cache_dir()?.join(safe_name);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("Failed to read cache file: {}", e))
}

#[tauri::command]
fn write_cache_file(filename: String, content: String) -> Result<(), String> {
    let safe_name = sanitize_filename(&filename)?;
    let path = get_cache_dir()?.join(safe_name);
    fs::write(&path, content).map_err(|e| format!("Failed to write cache file: {}", e))
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only http/https URLs are allowed".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn send_windows_notification(title: String, body: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let ps_script = r#"
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [System.Security.SecurityElement]::Escape($env:YKB_NOTIF_TITLE)
$b = [System.Security.SecurityElement]::Escape($env:YKB_NOTIF_BODY)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template='ToastText02'><text id='1'>$t</text><text id='2'>$b</text></binding></visual></toast>")
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe').Show($toast)
"#;
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_script])
            .env("YKB_NOTIF_TITLE", title)
            .env("YKB_NOTIF_BODY", body)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to launch notification: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (title, body);
    }
    Ok(())
}

#[tauri::command]
async fn toggle_floating_widget(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("floating_widget") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
            return Ok(false);
        } else {
            let _ = win.show();
            let _ = win.set_focus();
            return Ok(true);
        }
    }
    tauri::WebviewWindowBuilder::new(
        &app,
        "floating_widget",
        tauri::WebviewUrl::App("widget.html".into()),
    )
    .title("鸭考帮 · 今日安排")
    .inner_size(340.0, 460.0)
    .min_inner_size(260.0, 56.0)
    .always_on_top(true)
    .decorations(false)
    .resizable(true)
    .build()
    .map_err(|e| format!("Failed to create floating widget: {}", e))?;
    Ok(true)
}

#[tauri::command]
fn set_widget_always_on_top(app: tauri::AppHandle, pinned: bool) -> Result<(), String> {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("floating_widget") {
        win.set_always_on_top(pinned)
            .map_err(|e| format!("Failed to set always on top: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn resize_floating_widget(app: tauri::AppHandle, width: f64, height: f64) -> Result<(), String> {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("floating_widget") {
        win.set_size(tauri::LogicalSize::new(width, height))
            .map_err(|e| format!("Failed to resize floating widget: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
fn close_floating_widget(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("floating_widget") {
        win.close()
            .map_err(|e| format!("Failed to close floating widget: {}", e))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            use tauri::Manager;
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    if let Some(w) = window.app_handle().get_webview_window("floating_widget") {
                        let _ = w.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            read_cache_file,
            write_cache_file,
            open_external_url,
            send_windows_notification,
            toggle_floating_widget,
            set_widget_always_on_top,
            resize_floating_widget,
            close_floating_widget
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
