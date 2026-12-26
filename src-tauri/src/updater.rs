use crate::models::{DownloadedUpdate, UpdateInfo};
use reqwest::Client;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/matias-santurio/open-twitch/releases/latest";
pub const ALLOWED_DOWNLOAD_PREFIX: &str =
    "https://github.com/matias-santurio/open-twitch/releases/download/";

pub fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

pub fn current_platform() -> &'static str {
    #[cfg(target_os = "android")]
    {
        "android"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        "linux"
    }
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .split(['-', '+'])
        .next()?;
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

pub fn is_allowed_update_url(url: &str) -> bool {
    url.starts_with(ALLOWED_DOWNLOAD_PREFIX)
}

pub fn select_platform_asset(
    assets: &[Value],
    platform: &str,
) -> Option<(String, String, u64)> {
    let extract = |a: &Value| -> Option<(String, String, u64)> {
        let name = a.get("name")?.as_str()?.to_string();
        let url = a.get("browser_download_url")?.as_str()?.to_string();
        let size = a.get("size").and_then(|n| n.as_u64()).unwrap_or(0);
        if is_allowed_update_url(&url) {
            Some((name, url, size))
        } else {
            None
        }
    };

    let candidates: Vec<(String, String, u64)> = assets.iter().filter_map(extract).collect();
    let find_matching = |pred: &dyn Fn(&str) -> bool| -> Option<(String, String, u64)> {
        candidates
            .iter()
            .find(|(name, _, _)| pred(&name.to_lowercase()))
            .cloned()
    };

    match platform {
        "android" => find_matching(&|n| n.ends_with("android-arm64.apk"))
            .or_else(|| find_matching(&|n| n.ends_with(".apk"))),
        "windows" => find_matching(&|n| n.ends_with("-setup.exe"))
            .or_else(|| find_matching(&|n| n.ends_with(".exe")))
            .or_else(|| find_matching(&|n| n.ends_with(".msi"))),
        "macos" => {
            #[cfg(target_arch = "aarch64")]
            {
                find_matching(&|n| n.contains("aarch64") && n.ends_with(".dmg"))
                    .or_else(|| find_matching(&|n| n.ends_with(".dmg")))
            }
            #[cfg(not(target_arch = "aarch64"))]
            {
                find_matching(&|n| n.contains("x64") && n.ends_with(".dmg"))
                    .or_else(|| find_matching(&|n| n.ends_with(".dmg")))
            }
        }
        "linux" => find_matching(&|n| n.ends_with(".appimage"))
            .or_else(|| find_matching(&|n| n.ends_with(".deb"))),
        _ => None,
    }
}

pub async fn check_for_update(client: &Client) -> Result<UpdateInfo, String> {
    let resp = client
        .get(GITHUB_LATEST_RELEASE_URL)
        .header("Accept", "application/vnd.github+json")
        .header(
            "User-Agent",
            format!("OpenTwitch/{}", current_app_version()),
        )
        .send()
        .await
        .map_err(|e| format!("Failed to check for updates: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub release check returned HTTP {}",
            resp.status()
        ));
    }

    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub release JSON: {e}"))?;

    let tag = v
        .get("tag_name")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let latest_version = tag.trim_start_matches(['v', 'V']).to_string();
    let current = current_app_version().to_string();
    let has_update = is_newer_version(&current, &latest_version);

    let release_url = v
        .get("html_url")
        .and_then(|s| s.as_str())
        .unwrap_or("https://github.com/matias-santurio/open-twitch/releases/latest")
        .to_string();
    let release_notes = v
        .get("body")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let published_at = v
        .get("published_at")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();

    let platform = current_platform().to_string();
    let assets = v
        .get("assets")
        .and_then(|a| a.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    let selected = select_platform_asset(assets, &platform);
    let (asset_name, asset_url, asset_size) = match selected {
        Some((n, u, s)) => (Some(n), Some(u), s),
        None => (None, None, 0),
    };

    let can_install_in_app =
        asset_url.is_some() && matches!(platform.as_str(), "android" | "windows");

    Ok(UpdateInfo {
        current_version: current,
        latest_version,
        has_update,
        release_url,
        release_notes,
        published_at,
        platform,
        asset_name,
        asset_url,
        asset_size,
        can_install_in_app,
    })
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if cleaned.is_empty() {
        "OpenTwitch-update.bin".to_string()
    } else {
        cleaned
    }
}

pub async fn download_update_asset(
    cache_dir: &Path,
    asset_url: &str,
    asset_name: &str,
) -> Result<PathBuf, String> {
    if !is_allowed_update_url(asset_url) {
        return Err("Refused to download update from untrusted URL".to_string());
    }

    let updates_dir = cache_dir.join("updates");
    fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Failed to create updates cache dir: {e}"))?;

    let safe_name = sanitize_filename(asset_name);
    let final_path = updates_dir.join(&safe_name);
    let part_path = updates_dir.join(format!("{}.part", safe_name));

    let dl_client = Client::builder()
        .user_agent(format!("OpenTwitch/{}", current_app_version()))
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| format!("Failed to create download client: {e}"))?;

    let resp = dl_client
        .get(asset_url)
        .send()
        .await
        .map_err(|e| format!("Failed to download update: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Update download failed with HTTP {}",
            resp.status()
        ));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed while reading update bytes: {e}"))?;

    if bytes.len() < 1024 {
        return Err("Downloaded update file is unexpectedly small".to_string());
    }

    fs::write(&part_path, &bytes).map_err(|e| format!("Failed to write update file: {e}"))?;
    fs::rename(&part_path, &final_path)
        .map_err(|e| format!("Failed to finalize update file: {e}"))?;

    Ok(final_path)
}

pub async fn download_and_launch_update(
    cache_dir: &Path,
    asset_url: &str,
    asset_name: &str,
) -> Result<DownloadedUpdate, String> {
    let saved = download_update_asset(cache_dir, asset_url, asset_name).await?;
    let file_path = saved.to_string_lossy().to_string();
    let platform = current_platform().to_string();

    #[cfg(target_os = "windows")]
    {
        let lower = file_path.to_lowercase();
        if lower.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .args(["/i", &file_path])
                .spawn()
                .map_err(|e| format!("Failed to launch MSI installer: {e}"))?;
        } else {
            std::process::Command::new(&saved)
                .spawn()
                .map_err(|e| format!("Failed to launch Windows installer: {e}"))?;
        }
        return Ok(DownloadedUpdate {
            file_path,
            platform,
            launched: true,
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(DownloadedUpdate {
            file_path,
            platform,
            launched: false,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.2.3", "0.2.4"));
        assert!(is_newer_version("0.2.3", "v0.3.0"));
        assert!(is_newer_version("0.2.3", "1.0.0"));
        assert!(!is_newer_version("0.2.3", "0.2.3"));
        assert!(!is_newer_version("0.2.4", "0.2.3"));
        assert!(!is_newer_version("0.2.3", "invalid"));
    }

    #[test]
    fn enforces_strict_github_repo_download_prefix() {
        assert!(is_allowed_update_url(
            "https://github.com/matias-santurio/open-twitch/releases/download/v0.2.4/OpenTwitch_0.2.4_android-arm64.apk"
        ));
        assert!(!is_allowed_update_url(
            "https://evil.example/OpenTwitch.apk"
        ));
        assert!(!is_allowed_update_url(
            "http://github.com/matias-santurio/open-twitch/releases/download/v0.2.4/a.apk"
        ));
    }

    #[test]
    fn selects_correct_platform_assets() {
        let assets = vec![
            json!({
                "name": "OpenTwitch_0.2.4_x64-setup.exe",
                "browser_download_url": "https://github.com/matias-santurio/open-twitch/releases/download/v0.2.4/OpenTwitch_0.2.4_x64-setup.exe",
                "size": 5_000_000
            }),
            json!({
                "name": "OpenTwitch_0.2.4_android-arm64.apk",
                "browser_download_url": "https://github.com/matias-santurio/open-twitch/releases/download/v0.2.4/OpenTwitch_0.2.4_android-arm64.apk",
                "size": 12_000_000
            }),
        ];

        let android = select_platform_asset(&assets, "android").unwrap();
        assert_eq!(android.0, "OpenTwitch_0.2.4_android-arm64.apk");

        let windows = select_platform_asset(&assets, "windows").unwrap();
        assert_eq!(windows.0, "OpenTwitch_0.2.4_x64-setup.exe");
    }
}
