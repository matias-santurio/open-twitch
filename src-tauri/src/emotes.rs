use crate::models::EmoteItem;
use reqwest::Client;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Clone, Default)]
pub struct EmoteCache {
    global: Arc<RwLock<Option<Vec<EmoteItem>>>>,
    channels: Arc<RwLock<HashMap<String, Vec<EmoteItem>>>>,
}

impl EmoteCache {
    pub async fn get_channel_emotes(
        &self,
        client: &Client,
        broadcaster_id: &str,
    ) -> Vec<EmoteItem> {
        let global = self.get_or_fetch_global(client).await;

        let channel_emotes = if broadcaster_id.trim().is_empty() {
            Vec::new()
        } else {
            let cached = {
                let guard = self.channels.read().await;
                guard.get(broadcaster_id).cloned()
            };
            if let Some(list) = cached {
                list
            } else {
                let fetched = fetch_channel_all_providers(client, broadcaster_id).await;
                let mut guard = self.channels.write().await;
                guard.insert(broadcaster_id.to_string(), fetched.clone());
                fetched
            }
        };

        // Channel emotes take precedence over global emotes on code collision.
        let mut by_code: HashMap<String, EmoteItem> = HashMap::new();
        for item in global {
            by_code.insert(item.code.clone(), item);
        }
        for item in channel_emotes {
            by_code.insert(item.code.clone(), item);
        }
        by_code.into_values().collect()
    }

    async fn get_or_fetch_global(&self, client: &Client) -> Vec<EmoteItem> {
        {
            let guard = self.global.read().await;
            if let Some(list) = guard.as_ref() {
                return list.clone();
            }
        }
        let fetched = fetch_global_all_providers(client).await;
        let mut guard = self.global.write().await;
        *guard = Some(fetched.clone());
        fetched
    }
}

async fn fetch_global_all_providers(client: &Client) -> Vec<EmoteItem> {
    let (seven, bttv, ffz) = tokio::join!(
        fetch_7tv_global(client),
        fetch_bttv_global(client),
        fetch_ffz_global(client)
    );
    let mut out = Vec::new();
    out.extend(ffz);
    out.extend(bttv);
    out.extend(seven);
    out
}

async fn fetch_channel_all_providers(client: &Client, broadcaster_id: &str) -> Vec<EmoteItem> {
    let (seven, bttv, ffz) = tokio::join!(
        fetch_7tv_channel(client, broadcaster_id),
        fetch_bttv_channel(client, broadcaster_id),
        fetch_ffz_channel(client, broadcaster_id)
    );
    let mut out = Vec::new();
    out.extend(ffz);
    out.extend(bttv);
    out.extend(seven);
    out
}

fn parse_7tv_emote_list(emotes: &[Value]) -> Vec<EmoteItem> {
    let mut out = Vec::new();
    for e in emotes {
        let Some(code) = e.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(id) = e.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        let flags = e.get("flags").and_then(|v| v.as_u64()).unwrap_or(0);
        // 7TV zero-width flag bit is 1 << 0 (or data.flags 256)
        let data_flags = e
            .pointer("/data/flags")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let zero_width = (flags & 1) != 0 || (data_flags & 256) != 0;
        let url = format!("https://cdn.7tv.app/emote/{}/2x.webp", id);
        out.push(EmoteItem {
            code: code.to_string(),
            url,
            provider: "7tv".to_string(),
            zero_width,
        });
    }
    out
}

async fn fetch_7tv_global(client: &Client) -> Vec<EmoteItem> {
    let Ok(resp) = client
        .get("https://7tv.io/v3/emote-sets/global")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    json.get("emotes")
        .and_then(|v| v.as_array())
        .map(|arr| parse_7tv_emote_list(arr))
        .unwrap_or_default()
}

async fn fetch_7tv_channel(client: &Client, broadcaster_id: &str) -> Vec<EmoteItem> {
    let url = format!("https://7tv.io/v3/users/twitch/{}", broadcaster_id);
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    json.pointer("/emote_set/emotes")
        .and_then(|v| v.as_array())
        .map(|arr| parse_7tv_emote_list(arr))
        .unwrap_or_default()
}

fn parse_bttv_list(arr: &[Value]) -> Vec<EmoteItem> {
    arr.iter()
        .filter_map(|e| {
            let code = e.get("code")?.as_str()?.to_string();
            let id = e.get("id")?.as_str()?;
            Some(EmoteItem {
                code,
                url: format!("https://cdn.betterttv.net/emote/{}/2x", id),
                provider: "bttv".to_string(),
                zero_width: false,
            })
        })
        .collect()
}

async fn fetch_bttv_global(client: &Client) -> Vec<EmoteItem> {
    let Ok(resp) = client
        .get("https://api.betterttv.net/3/cached/emotes/global")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    json.as_array()
        .map(|a| parse_bttv_list(a))
        .unwrap_or_default()
}

async fn fetch_bttv_channel(client: &Client, broadcaster_id: &str) -> Vec<EmoteItem> {
    let url = format!(
        "https://api.betterttv.net/3/cached/users/twitch/{}",
        broadcaster_id
    );
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if let Some(arr) = json.get("channelEmotes").and_then(|v| v.as_array()) {
        out.extend(parse_bttv_list(arr));
    }
    if let Some(arr) = json.get("sharedEmotes").and_then(|v| v.as_array()) {
        out.extend(parse_bttv_list(arr));
    }
    out
}

fn parse_ffz_sets(sets: &serde_json::Map<String, Value>) -> Vec<EmoteItem> {
    let mut out = Vec::new();
    for set in sets.values() {
        let Some(emoticons) = set.get("emoticons").and_then(|v| v.as_array()) else {
            continue;
        };
        for e in emoticons {
            let Some(code) = e.get("name").and_then(|v| v.as_str()) else {
                continue;
            };
            let url = e
                .pointer("/urls/2")
                .or_else(|| e.pointer("/urls/1"))
                .and_then(|v| v.as_str())
                .map(|u| {
                    if u.starts_with("//") {
                        format!("https:{u}")
                    } else {
                        u.to_string()
                    }
                });
            if let Some(url) = url {
                out.push(EmoteItem {
                    code: code.to_string(),
                    url,
                    provider: "ffz".to_string(),
                    zero_width: false,
                });
            }
        }
    }
    out
}

async fn fetch_ffz_global(client: &Client) -> Vec<EmoteItem> {
    let Ok(resp) = client
        .get("https://api.frankerfacez.com/v1/set/global")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    json.get("sets")
        .and_then(|v| v.as_object())
        .map(parse_ffz_sets)
        .unwrap_or_default()
}

async fn fetch_ffz_channel(client: &Client, broadcaster_id: &str) -> Vec<EmoteItem> {
    let url = format!("https://api.frankerfacez.com/v1/room/id/{}", broadcaster_id);
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    json.get("sets")
        .and_then(|v| v.as_object())
        .map(parse_ffz_sets)
        .unwrap_or_default()
}
