use crate::models::PersistedState;
use std::fs;
use std::path::{Path, PathBuf};

pub fn state_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("opentwitch-state.json")
}

pub fn load_state(app_data_dir: &Path) -> PersistedState {
    let path = state_file_path(app_data_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return PersistedState::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_state(app_data_dir: &Path, state: &PersistedState) -> Result<(), String> {
    fs::create_dir_all(app_data_dir)
        .map_err(|e| format!("Failed to create app data directory: {e}"))?;
    let path = state_file_path(app_data_dir);
    let tmp = app_data_dir.join("opentwitch-state.json.tmp");
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize state: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Failed to write state temp file: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to commit state file: {e}"))?;
    Ok(())
}
