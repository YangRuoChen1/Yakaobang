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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![read_cache_file, write_cache_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
