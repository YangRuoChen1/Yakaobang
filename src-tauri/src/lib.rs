use std::fs;
use std::path::PathBuf;
use std::process::Child;
use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "windows")]
static FOCUS_GUARD_CHILD: OnceLock<Mutex<Option<Child>>> = OnceLock::new();

#[cfg(target_os = "windows")]
fn get_focus_guard_slot() -> &'static Mutex<Option<Child>> {
    FOCUS_GUARD_CHILD.get_or_init(|| Mutex::new(None))
}

fn stop_windows_focus_guard_inner() {
    #[cfg(target_os = "windows")]
    {
        if let Ok(mut guard) = get_focus_guard_slot().lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn run_ps_output(script: &str, sta: bool) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let wrapped = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8;\n{}",
        script
    );
    let mut cmd = std::process::Command::new("powershell");
    if sta {
        cmd.arg("-STA");
    }
    cmd.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &wrapped])
        .creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("Failed to run PowerShell: {}", e))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "PowerShell command failed".to_string()
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[tauri::command]
fn list_open_windows() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let ps = r#"
$ErrorActionPreference = 'SilentlyContinue'
$skip = @('explorer.exe','applicationframehost.exe','shellexperiencehost.exe','searchhost.exe','textinputhost.exe','lockapp.exe','systemsettings.exe','yakaobang.exe')
$seen = @{}
$res = @()
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | ForEach-Object {
    $exe = ($_.ProcessName + '.exe').ToLower()
    if ($skip -contains $exe -or $exe -like '*yakaobang*') { return }
    $key = $exe + '|' + $_.MainWindowTitle
    if ($seen.ContainsKey($key)) { return }
    $seen[$key] = $true
    $res += [PSCustomObject]@{
        name = $_.ProcessName
        exeName = $exe
        windowTitle = $_.MainWindowTitle
    }
}
if ($res.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($res) -Compress }
"#;
        let out = run_ps_output(ps, false)?;
        if out.is_empty() { Ok("[]".to_string()) } else { Ok(out) }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok("[]".to_string())
    }
}

#[tauri::command]
fn list_installed_apps() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let ps = r#"
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject WScript.Shell
$dirs = @(
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs",
    "$env:ALLUSERSPROFILE\Microsoft\Windows\Start Menu\Programs"
)
$ignoreWords = @('uninstall','卸载','help','帮助','readme','update','更新','website','官方网站')
$seen = @{}
$res = @()
foreach ($d in $dirs) {
    if (-not (Test-Path $d)) { continue }
    Get-ChildItem -Path $d -Filter '*.lnk' -Recurse | ForEach-Object {
        $baseName = $_.BaseName.Trim()
        if (-not $baseName) { return }
        $lowerName = $baseName.ToLower()
        foreach ($w in $ignoreWords) { if ($lowerName -like "*$w*") { return } }
        $sc = $shell.CreateShortcut($_.FullName)
        $target = $sc.TargetPath
        if (-not $target -or -not $target.ToLower().EndsWith('.exe')) { return }
        $exe = [System.IO.Path]::GetFileName($target).ToLower()
        if (-not $exe -or $exe -like '*unins*' -or $exe -like '*yakaobang*') { return }
        $key = $exe
        if ($seen.ContainsKey($key)) { return }
        $seen[$key] = $true
        $res += [PSCustomObject]@{
            name = $baseName
            exeName = $exe
        }
    }
}
$sorted = @($res | Sort-Object name)
if ($sorted.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $sorted -Compress }
"#;
        let out = run_ps_output(ps, false)?;
        if out.is_empty() { Ok("[]".to_string()) } else { Ok(out) }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok("[]".to_string())
    }
}

#[tauri::command]
fn get_active_browser_domain() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let ps = r#"
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
function Extract-Domain($raw) {
    if (-not $raw) { return '' }
    $s = $raw.Trim().ToLower()
    $s = $s -replace '^[a-z]+://',''
    $s = $s -replace '/.*$',''
    $s = $s -replace '\?.*$',''
    $s = $s -replace '#.*$',''
    $s = $s -replace ':\d+$',''
    $s = $s -replace '^www\.',''
    if ($s -notmatch '\.' -or $s -match '\s') { return '' }
    return $s.Trim()
}
$procs = Get-Process -Name 'msedge','chrome' | Where-Object { $_.MainWindowHandle -ne 0 }
foreach ($p in $procs) {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
    if (-not $root) { continue }
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Edit
    )
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
    foreach ($e in $edits) {
        $vp = $null
        if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            $val = $vp.Current.Value
            $dom = Extract-Domain $val
            if ($dom) {
                Write-Output $dom
                exit 0
            }
        }
    }
}
Write-Output ''
"#;
        run_ps_output(ps, false)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(String::new())
    }
}

#[tauri::command]
fn pick_app_file() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let ps = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择允许使用的软件快捷方式或程序'
$dlg.Filter = '应用或快捷方式 (*.lnk;*.exe)|*.lnk;*.exe|所有文件 (*.*)|*.*'
$dlg.Multiselect = $false
$res = $dlg.ShowDialog()
if ($res -ne [System.Windows.Forms.DialogResult]::OK) {
    Write-Output ''
    exit 0
}
$path = $dlg.FileName
$baseName = [System.IO.Path]::GetFileNameWithoutExtension($path)
$exePath = $path
if ($path.ToLower().EndsWith('.lnk')) {
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($path)
    if ($sc.TargetPath) { $exePath = $sc.TargetPath }
}
$exeName = [System.IO.Path]::GetFileName($exePath).ToLower()
if (-not $exeName.EndsWith('.exe')) {
    Write-Output ''
    exit 0
}
$obj = [PSCustomObject]@{ name = $baseName; exeName = $exeName }
ConvertTo-Json -InputObject $obj -Compress
"#;
        run_ps_output(ps, true)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(String::new())
    }
}

#[tauri::command]
fn start_windows_focus_guard(
    allowed_exes: Vec<String>,
    allowed_domains: Vec<String>,
) -> Result<(), String> {
    stop_windows_focus_guard_inner();
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let exes_joined = allowed_exes
            .into_iter()
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("|");
        let domains_joined = allowed_domains
            .into_iter()
            .map(|s| {
                let mut d = s.trim().to_lowercase();
                if let Some(pos) = d.find("://") {
                    d = d[pos + 3..].to_string();
                }
                if let Some(pos) = d.find('/') {
                    d = d[..pos].to_string();
                }
                if let Some(pos) = d.find(':') {
                    d = d[..pos].to_string();
                }
                if let Some(stripped) = d.strip_prefix("www.") {
                    d = stripped.to_string();
                }
                d
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("|");

        let ps_guard = r#"
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class YkbWin32 {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@

$builtInAllow = @(
    'explorer.exe','taskmgr.exe','dwm.exe','shellexperiencehost.exe',
    'searchhost.exe','applicationframehost.exe','lockapp.exe',
    'textinputhost.exe','startmenuexperiencehost.exe','yakaobang.exe'
)
$userExes = @()
if ($env:YKB_ALLOWED_EXES) {
    $userExes = $env:YKB_ALLOWED_EXES.Split('|') | Where-Object { $_ -ne '' }
}
$userDomains = @()
if ($env:YKB_ALLOWED_DOMAINS) {
    $userDomains = $env:YKB_ALLOWED_DOMAINS.Split('|') | Where-Object { $_ -ne '' }
}

function Normalize-Domain($raw) {
    if (-not $raw) { return '' }
    $s = $raw.Trim().ToLower()
    $s = $s -replace '^[a-z]+://',''
    $s = $s -replace '/.*$',''
    $s = $s -replace '\?.*$',''
    $s = $s -replace '#.*$',''
    $s = $s -replace ':\d+$',''
    $s = $s -replace '^www\.',''
    if ($s -notmatch '\.' -or $s -match '\s') { return '' }
    return $s.Trim()
}

function Bring-YaKaoBangFront {
    $ykb = Get-Process | Where-Object { $_.ProcessName -like '*yakaobang*' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($ykb) {
        [YkbWin32]::ShowWindow($ykb.MainWindowHandle, 9) | Out-Null
        [YkbWin32]::SetForegroundWindow($ykb.MainWindowHandle) | Out-Null
    }
}

function Get-BrowserDomain($hwnd) {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if (-not $root) { return '' }
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Edit
    )
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
    foreach ($e in $edits) {
        $vp = $null
        if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            $dom = Normalize-Domain $vp.Current.Value
            if ($dom) { return $dom }
        }
    }
    return ''
}

function Is-DomainAllowed($dom) {
    if (-not $dom) { return $true }
    foreach ($a in $userDomains) {
        if ($dom -eq $a -or $dom.EndsWith(".$a")) { return $true }
    }
    return $false
}

while ($true) {
    $hwnd = [YkbWin32]::GetForegroundWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
        $pidVal = [uint32]0
        [YkbWin32]::GetWindowThreadProcessId($hwnd, [ref]$pidVal) | Out-Null
        if ($pidVal -gt 0) {
            $proc = Get-Process -Id $pidVal
            if ($proc) {
                $exe = ($proc.ProcessName + '.exe').ToLower()
                $isSelf = ($exe -like '*yakaobang*')
                if (-not $isSelf) {
                    $allowed = ($builtInAllow -contains $exe) -or ($userExes -contains $exe)
                    if (-not $allowed) {
                        [YkbWin32]::ShowWindow($hwnd, 6) | Out-Null
                        Bring-YaKaoBangFront
                    } elseif (($exe -eq 'chrome.exe' -or $exe -eq 'msedge.exe') -and $userDomains.Count -gt 0) {
                        $dom = Get-BrowserDomain $hwnd
                        if ($dom -and -not (Is-DomainAllowed $dom)) {
                            [YkbWin32]::ShowWindow($hwnd, 6) | Out-Null
                            Bring-YaKaoBangFront
                        }
                    }
                }
            }
        }
    }
    Start-Sleep -Milliseconds 1000
}
"#;
        let child = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                ps_guard,
            ])
            .env("YKB_ALLOWED_EXES", exes_joined)
            .env("YKB_ALLOWED_DOMAINS", domains_joined)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to start Windows focus guard: {}", e))?;

        if let Ok(mut guard) = get_focus_guard_slot().lock() {
            *guard = Some(child);
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (allowed_exes, allowed_domains);
    }
    Ok(())
}

#[tauri::command]
fn stop_windows_focus_guard() -> Result<(), String> {
    stop_windows_focus_guard_inner();
    Ok(())
}

#[tauri::command]
async fn download_and_install_windows_update(app: tauri::AppHandle, url: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::io::{BufRead, BufReader};
        use std::os::windows::process::CommandExt;
        use std::process::Stdio;
        use tauri::{Emitter, Manager};

        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let clean_url = url.trim().to_string();
        if !clean_url.starts_with("https://") && !clean_url.starts_with("http://") {
            return Err("仅支持 http/https 更新地址".to_string());
        }
        let current_exe = std::env::current_exe()
            .map_err(|e| format!("无法获取当前程序路径: {}", e))?;
        let tmp_exe = std::env::temp_dir().join("YaKaoBang-Update-New.exe");
        let tmp_exe_str = tmp_exe.to_string_lossy().to_string();
        let current_exe_str = current_exe.to_string_lossy().to_string();

        let app_clone = app.clone();
        let url_clone = clean_url.clone();
        let tmp_clone = tmp_exe_str.clone();
        let dl_result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let ps_dl = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = $env:YKB_UPD_URL
$outPath = $env:YKB_UPD_OUT
$candidates = @()
if ($base.StartsWith('https://github.com/')) {
    $candidates += @{ label = '国内加速 1'; url = 'https://ghfast.top/' + $base }
    $candidates += @{ label = '国内加速 2'; url = 'https://gh-proxy.com/' + $base }
    $candidates += @{ label = '国内加速 3'; url = 'https://ghproxy.net/' + $base }
    $candidates += @{ label = 'GitHub 直连'; url = $base }
} else {
    $candidates += @{ label = '更新服务器'; url = $base }
}
$totalRoutes = $candidates.Count
$lastErr = '网络异常'
for ($i = 0; $i -lt $totalRoutes; $i++) {
    $cand = $candidates[$i]
    $routeLabel = "$($cand.label) ($($i + 1)/$totalRoutes)"
    $resp = $null
    $inStream = $null
    $outStream = $null
    try {
        if (Test-Path $outPath) { Remove-Item $outPath -Force -ErrorAction SilentlyContinue }
        Write-Output (@{ loaded = 0; total = -1; pct = 0; speedBps = 0; source = $routeLabel; statusText = "正在连接 $routeLabel..." } | ConvertTo-Json -Compress)
        [Console]::Out.Flush()

        $req = [System.Net.HttpWebRequest]::Create($cand.url)
        $req.AllowAutoRedirect = $true
        $req.MaximumAutomaticRedirections = 8
        $req.Timeout = 10000
        $req.ReadWriteTimeout = 30000
        $req.UserAgent = 'YaKaoBang-Windows'

        $resp = $req.GetResponse()
        $total = $resp.ContentLength
        $inStream = $resp.GetResponseStream()
        $outStream = [System.IO.File]::Create($outPath)
        $buf = New-Object byte[] 65536
        $loaded = [int64]0
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $lastMs = 0
        $lastLoaded = [int64]0
        $smoothSpeed = 0.0

        while (($n = $inStream.Read($buf, 0, $buf.Length)) -gt 0) {
            $outStream.Write($buf, 0, $n)
            $loaded += $n
            $nowMs = $sw.ElapsedMilliseconds
            if (($nowMs - $lastMs) -ge 150) {
                $dt = [Math]::Max(0.05, ($nowMs - $lastMs) / 1000.0)
                $inst = ($loaded - $lastLoaded) / $dt
                if ($smoothSpeed -gt 0) { $smoothSpeed = $smoothSpeed * 0.65 + $inst * 0.35 } else { $smoothSpeed = $inst }
                $lastMs = $nowMs
                $lastLoaded = $loaded
                $pct = if ($total -gt 0) { [Math]::Min(99, [int](($loaded * 100.0) / $total)) } else { -1 }
                Write-Output (@{ loaded = $loaded; total = $total; pct = $pct; speedBps = [Math]::Round($smoothSpeed); source = $routeLabel } | ConvertTo-Json -Compress)
                [Console]::Out.Flush()
            }
        }
        $outStream.Flush()
        $outStream.Close(); $outStream = $null
        $inStream.Close(); $inStream = $null
        $resp.Close(); $resp = $null

        if ($loaded -lt 2097152) {
            throw "下载文件过小（$loaded 字节），可能为异常页面"
        }
        $finalTotal = if ($total -gt 0) { $total } else { $loaded }
        Write-Output (@{ loaded = $loaded; total = $finalTotal; pct = 100; speedBps = 0; source = $routeLabel; statusText = '下载完成，正在覆盖安装并重启...' } | ConvertTo-Json -Compress)
        [Console]::Out.Flush()
        exit 0
    } catch {
        $lastErr = "${routeLabel}：$($_.Exception.Message)"
        if ($outStream) { try { $outStream.Close() } catch {} }
        if ($inStream) { try { $inStream.Close() } catch {} }
        if ($resp) { try { $resp.Close() } catch {} }
        if (Test-Path $outPath) { Remove-Item $outPath -Force -ErrorAction SilentlyContinue }
    }
}
Write-Error "所有下载线路均失败（最后错误：$lastErr）"
exit 1
"#;
            let mut child = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_dl])
                .env("YKB_UPD_URL", &url_clone)
                .env("YKB_UPD_OUT", &tmp_clone)
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("无法启动下载器: {}", e))?;

            if let Some(stdout) = child.stdout.take() {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim();
                    if trimmed.starts_with('{') {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                            let _ = app_clone.emit("ykb_win_update_progress", val);
                        }
                    }
                }
            }
            let output = child
                .wait_with_output()
                .map_err(|e| format!("等待下载结果失败: {}", e))?;
            if !output.status.success() {
                let err_txt = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(if err_txt.is_empty() {
                    "下载更新失败，请检查网络".to_string()
                } else {
                    err_txt
                });
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("更新任务异常: {}", e))?;

        dl_result?;

        // Clean up background helper processes/windows before replacing the running EXE
        stop_windows_focus_guard_inner();
        if let Some(w) = app.get_webview_window("floating_widget") {
            let _ = w.destroy();
        }

        // Launch detached PowerShell script to wait for this process to exit, replace EXE, and relaunch
        let ps_apply = r#"
Start-Sleep -Milliseconds 1200
$src = $env:YKB_UPD_SRC
$dst = $env:YKB_UPD_DST
for ($i = 0; $i -lt 30; $i++) {
    try {
        Copy-Item -Path $src -Destination $dst -Force -ErrorAction Stop
        break
    } catch {
        Start-Sleep -Milliseconds 500
    }
}
Remove-Item -Path $src -Force -ErrorAction SilentlyContinue
Start-Process -FilePath $dst
"#;
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_apply])
            .env("YKB_UPD_SRC", &tmp_exe_str)
            .env("YKB_UPD_DST", &current_exe_str)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("启动自动覆盖脚本失败: {}", e))?;

        app.exit(0);
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, url);
        Err("当前平台不支持 Windows 自动更新".to_string())
    }
}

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
                    stop_windows_focus_guard_inner();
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
            close_floating_widget,
            list_open_windows,
            list_installed_apps,
            get_active_browser_domain,
            pick_app_file,
            start_windows_focus_guard,
            stop_windows_focus_guard,
            download_and_install_windows_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
