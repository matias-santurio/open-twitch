use crate::models::{CategoryCard, ChannelDetails, StreamCard, VodCard};
use rand::Rng;
use reqwest::Client;
use serde_json::{json, Value};

pub const TWITCH_GQL_URL: &str = "https://gql.twitch.tv/gql";
pub const TWITCH_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";
pub const TWITCH_USHER_LIVE: &str = "https://usher.ttvnw.net/api/channel/hls";
pub const TWITCH_USHER_VOD: &str = "https://usher.ttvnw.net/vod";

#[derive(Debug, Clone)]
pub struct PlaybackToken {
    pub value: String,
    pub signature: String,
}

pub fn build_http_client() -> Client {
    Client::builder()
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .expect("failed to build reqwest client")
}

async fn gql_request(client: &Client, payload: Value) -> Result<Value, String> {
    let resp = client
        .post(TWITCH_GQL_URL)
        .header("Client-Id", TWITCH_CLIENT_ID)
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Network error contacting Twitch GQL: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Twitch GQL returned HTTP {}", resp.status()));
    }

    resp.json::<Value>()
        .await
        .map_err(|e| format!("Failed to parse Twitch GQL JSON: {e}"))
}

fn format_thumb(url: &str, width: u32, height: u32) -> String {
    url.replace("{width}", &width.to_string())
        .replace("{height}", &height.to_string())
        .replace("%{width}", &width.to_string())
        .replace("%{height}", &height.to_string())
}

fn parse_stream_node(node: &Value) -> Option<StreamCard> {
    let broadcaster = node.get("broadcaster")?;
    let login = broadcaster.get("login")?.as_str()?.to_string();
    let display_name = broadcaster
        .get("displayName")
        .and_then(|v| v.as_str())
        .unwrap_or(&login)
        .to_string();
    let broadcaster_id = broadcaster
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let avatar_url = broadcaster
        .get("profileImageURL")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let title = node
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let game_name = node
        .get("game")
        .and_then(|g| g.get("displayName").or_else(|| g.get("name")))
        .and_then(|v| v.as_str())
        .unwrap_or("Just Chatting")
        .to_string();
    let viewer_count = node
        .get("viewersCount")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let raw_thumb = node
        .get("previewImageURL")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let thumbnail_url = if raw_thumb.is_empty() {
        format!(
            "https://static-cdn.jtvnw.net/previews-ttv/live_user_{}-640x360.jpg",
            login.to_lowercase()
        )
    } else {
        format_thumb(raw_thumb, 640, 360)
    };
    let started_at = node
        .get("createdAt")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let tags = node
        .get("freeformTags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                .take(4)
                .collect()
        })
        .unwrap_or_default();

    Some(StreamCard {
        broadcaster_id,
        login,
        display_name,
        title,
        game_name,
        viewer_count,
        thumbnail_url,
        avatar_url,
        started_at,
        is_live: true,
        tags,
    })
}

pub async fn fetch_top_streams(
    client: &Client,
    limit: u32,
    category_name: Option<String>,
) -> Result<Vec<StreamCard>, String> {
    let clamped = limit.clamp(1, 50);
    let data = if let Some(game) = category_name.filter(|s| !s.trim().is_empty()) {
        let query = r#"
            query CategoryStreams($name: String!, $first: Int!) {
                game(name: $name) {
                    streams(first: $first) {
                        edges {
                            node {
                                id
                                title
                                viewersCount
                                createdAt
                                previewImageURL(width: 640, height: 360)
                                game { displayName name }
                                freeformTags { name }
                                broadcaster {
                                    id
                                    login
                                    displayName
                                    profileImageURL(width: 70)
                                }
                            }
                        }
                    }
                }
            }
        "#;
        let v = gql_request(
            client,
            json!({ "query": query, "variables": { "name": game, "first": clamped } }),
        )
        .await?;
        v.pointer("/data/game/streams/edges").cloned()
    } else {
        let query = r#"
            query TopStreams($first: Int!) {
                streams(first: $first) {
                    edges {
                        node {
                            id
                            title
                            viewersCount
                            createdAt
                            previewImageURL(width: 640, height: 360)
                            game { displayName name }
                            freeformTags { name }
                            broadcaster {
                                id
                                login
                                displayName
                                profileImageURL(width: 70)
                            }
                        }
                    }
                }
            }
        "#;
        let v = gql_request(
            client,
            json!({ "query": query, "variables": { "first": clamped } }),
        )
        .await?;
        v.pointer("/data/streams/edges").cloned()
    };

    let edges = data
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();

    let streams = edges
        .iter()
        .filter_map(|e| e.get("node").and_then(parse_stream_node))
        .collect();

    Ok(streams)
}

pub async fn fetch_top_categories(client: &Client, limit: u32) -> Result<Vec<CategoryCard>, String> {
    let clamped = limit.clamp(1, 40);
    let query = r#"
        query TopGames($first: Int!) {
            games(first: $first) {
                edges {
                    node {
                        id
                        name
                        displayName
                        viewersCount
                        boxArtURL(width: 285, height: 380)
                    }
                }
            }
        }
    "#;
    let v = gql_request(
        client,
        json!({ "query": query, "variables": { "first": clamped } }),
    )
    .await?;

    let edges = v
        .pointer("/data/games/edges")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();

    let cats = edges
        .iter()
        .filter_map(|edge| {
            let n = edge.get("node")?;
            let id = n.get("id")?.as_str()?.to_string();
            let name = n.get("name")?.as_str()?.to_string();
            let display_name = n
                .get("displayName")
                .and_then(|v| v.as_str())
                .unwrap_or(&name)
                .to_string();
            let viewers_count = n.get("viewersCount").and_then(|v| v.as_u64()).unwrap_or(0);
            let box_art_url = format_thumb(
                n.get("boxArtURL").and_then(|v| v.as_str()).unwrap_or(""),
                285,
                380,
            );
            Some(CategoryCard {
                id,
                name,
                display_name,
                viewers_count,
                box_art_url,
            })
        })
        .collect();

    Ok(cats)
}

pub async fn search_channels(client: &Client, term: &str) -> Result<Vec<StreamCard>, String> {
    let clean = term.trim();
    if clean.is_empty() {
        return Ok(Vec::new());
    }

    let query = r#"
        query SearchChannels($query: String!) {
            searchSuggestions(queryFragment: $query) {
                edges {
                    node {
                        text
                        content {
                            ... on SearchSuggestionChannel {
                                id
                                login
                                profileImageURL(width: 70)
                                isLive
                                user {
                                    displayName
                                    stream {
                                        title
                                        viewersCount
                                        createdAt
                                        previewImageURL(width: 640, height: 360)
                                        game { displayName name }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    "#;

    let v = gql_request(
        client,
        json!({ "query": query, "variables": { "query": clean } }),
    )
    .await?;

    let edges = v
        .pointer("/data/searchSuggestions/edges")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();
    for edge in edges {
        let Some(content) = edge.pointer("/node/content") else {
            continue;
        };
        let Some(login) = content.get("login").and_then(|s| s.as_str()) else {
            continue;
        };
        let id = content
            .get("id")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let avatar_url = content
            .get("profileImageURL")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let is_live = content
            .get("isLive")
            .and_then(|b| b.as_bool())
            .unwrap_or(false);
        let user = content.get("user");
        let display_name = user
            .and_then(|u| u.get("displayName"))
            .and_then(|s| s.as_str())
            .unwrap_or(login)
            .to_string();
        let stream = user.and_then(|u| u.get("stream"));
        let title = stream
            .and_then(|s| s.get("title"))
            .and_then(|t| t.as_str())
            .unwrap_or(if is_live { "Live stream" } else { "Offline" })
            .to_string();
        let viewer_count = stream
            .and_then(|s| s.get("viewersCount"))
            .and_then(|n| n.as_u64())
            .unwrap_or(0);
        let game_name = stream
            .and_then(|s| s.get("game"))
            .and_then(|g| g.get("displayName").or_else(|| g.get("name")))
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let started_at = stream
            .and_then(|s| s.get("createdAt"))
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let thumbnail_url = stream
            .and_then(|s| s.get("previewImageURL"))
            .and_then(|s| s.as_str())
            .map(|u| format_thumb(u, 640, 360))
            .unwrap_or_else(|| {
                if is_live {
                    format!(
                        "https://static-cdn.jtvnw.net/previews-ttv/live_user_{}-640x360.jpg",
                        login.to_lowercase()
                    )
                } else {
                    avatar_url.clone()
                }
            });

        out.push(StreamCard {
            broadcaster_id: id,
            login: login.to_string(),
            display_name,
            title,
            game_name,
            viewer_count,
            thumbnail_url,
            avatar_url,
            started_at,
            is_live,
            tags: Vec::new(),
        });
    }

    Ok(out)
}

pub async fn fetch_channel_details(
    client: &Client,
    login: &str,
) -> Result<ChannelDetails, String> {
    let clean_login = login.trim().to_lowercase();
    if clean_login.is_empty() {
        return Err("Channel login is empty".to_string());
    }

    let query = r#"
        query ChannelDetails($login: String!) {
            user(login: $login) {
                id
                login
                displayName
                description
                profileImageURL(width: 150)
                followers { totalCount }
                stream {
                    id
                    title
                    viewersCount
                    createdAt
                    previewImageURL(width: 640, height: 360)
                    game { displayName name }
                    freeformTags { name }
                }
                videos(first: 16, type: ARCHIVE, sort: TIME) {
                    edges {
                        node {
                            id
                            title
                            lengthSeconds
                            viewCount
                            createdAt
                            previewThumbnailURL(width: 480, height: 270)
                            game { displayName name }
                        }
                    }
                }
            }
        }
    "#;

    let v = gql_request(
        client,
        json!({ "query": query, "variables": { "login": clean_login } }),
    )
    .await?;

    let user = v
        .pointer("/data/user")
        .filter(|u| !u.is_null())
        .ok_or_else(|| format!("Channel '{}' not found", clean_login))?;

    let id = user.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let login = user
        .get("login")
        .and_then(|s| s.as_str())
        .unwrap_or(&clean_login)
        .to_string();
    let display_name = user
        .get("displayName")
        .and_then(|s| s.as_str())
        .unwrap_or(&login)
        .to_string();
    let description = user
        .get("description")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let avatar_url = user
        .get("profileImageURL")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let followers_count = user
        .pointer("/followers/totalCount")
        .and_then(|n| n.as_u64())
        .unwrap_or(0);

    let stream = user.get("stream").filter(|s| !s.is_null()).map(|s| {
        let title = s.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let game_name = s
            .get("game")
            .and_then(|g| g.get("displayName").or_else(|| g.get("name")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let viewer_count = s.get("viewersCount").and_then(|v| v.as_u64()).unwrap_or(0);
        let started_at = s.get("createdAt").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let thumbnail_url = s
            .get("previewImageURL")
            .and_then(|v| v.as_str())
            .map(|u| format_thumb(u, 640, 360))
            .unwrap_or_else(|| {
                format!(
                    "https://static-cdn.jtvnw.net/previews-ttv/live_user_{}-640x360.jpg",
                    login.to_lowercase()
                )
            });
        let tags = s
            .get("freeformTags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(|x| x.to_string()))
                    .take(4)
                    .collect()
            })
            .unwrap_or_default();

        StreamCard {
            broadcaster_id: id.clone(),
            login: login.clone(),
            display_name: display_name.clone(),
            title,
            game_name,
            viewer_count,
            thumbnail_url,
            avatar_url: avatar_url.clone(),
            started_at,
            is_live: true,
            tags,
        }
    });

    let vods = user
        .pointer("/videos/edges")
        .and_then(|e| e.as_array())
        .map(|edges| {
            edges
                .iter()
                .filter_map(|edge| {
                    let n = edge.get("node")?;
                    let vid = n.get("id")?.as_str()?.to_string();
                    let title = n.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let duration_seconds =
                        n.get("lengthSeconds").and_then(|v| v.as_u64()).unwrap_or(0);
                    let view_count = n.get("viewCount").and_then(|v| v.as_u64()).unwrap_or(0);
                    let created_at = n
                        .get("createdAt")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let thumbnail_url = format_thumb(
                        n.get("previewThumbnailURL")
                            .and_then(|v| v.as_str())
                            .unwrap_or(""),
                        480,
                        270,
                    );
                    let game_name = n
                        .get("game")
                        .and_then(|g| g.get("displayName").or_else(|| g.get("name")))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();

                    Some(VodCard {
                        id: vid,
                        title,
                        channel_login: login.clone(),
                        channel_display_name: display_name.clone(),
                        thumbnail_url,
                        duration_seconds,
                        view_count,
                        created_at,
                        game_name,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(ChannelDetails {
        id,
        login,
        display_name,
        description,
        avatar_url,
        followers_count,
        is_live: stream.is_some(),
        stream,
        vods,
    })
}

pub async fn fetch_favorites_live_status(
    client: &Client,
    logins: &[String],
) -> Result<Vec<StreamCard>, String> {
    if logins.is_empty() {
        return Ok(Vec::new());
    }

    let clean_logins: Vec<String> = logins
        .iter()
        .map(|l| l.trim().to_lowercase())
        .filter(|l| !l.is_empty())
        .take(50)
        .collect();

    let query = r#"
        query UsersStatus($logins: [String!]!) {
            users(logins: $logins) {
                id
                login
                displayName
                profileImageURL(width: 70)
                stream {
                    title
                    viewersCount
                    createdAt
                    previewImageURL(width: 640, height: 360)
                    game { displayName name }
                }
            }
        }
    "#;

    let v = gql_request(
        client,
        json!({ "query": query, "variables": { "logins": clean_logins } }),
    )
    .await?;

    let users = v
        .pointer("/data/users")
        .and_then(|u| u.as_array())
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();
    for u in users {
        if u.is_null() {
            continue;
        }
        let Some(login) = u.get("login").and_then(|s| s.as_str()) else {
            continue;
        };
        let id = u.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
        let display_name = u
            .get("displayName")
            .and_then(|s| s.as_str())
            .unwrap_or(login)
            .to_string();
        let avatar_url = u
            .get("profileImageURL")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let stream = u.get("stream").filter(|s| !s.is_null());
        let is_live = stream.is_some();
        let title = stream
            .and_then(|s| s.get("title"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let game_name = stream
            .and_then(|s| s.get("game"))
            .and_then(|g| g.get("displayName").or_else(|| g.get("name")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let viewer_count = stream
            .and_then(|s| s.get("viewersCount"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let started_at = stream
            .and_then(|s| s.get("createdAt"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let thumbnail_url = stream
            .and_then(|s| s.get("previewImageURL"))
            .and_then(|v| v.as_str())
            .map(|url| format_thumb(url, 640, 360))
            .unwrap_or_default();

        out.push(StreamCard {
            broadcaster_id: id,
            login: login.to_string(),
            display_name,
            title,
            game_name,
            viewer_count,
            thumbnail_url,
            avatar_url,
            started_at,
            is_live,
            tags: Vec::new(),
        });
    }

    Ok(out)
}

pub async fn fetch_stream_access_token(
    client: &Client,
    channel: &str,
    player_type: &str,
) -> Result<PlaybackToken, String> {
    let clean = channel.trim().to_lowercase();
    let query = r#"
        query PlaybackAccessToken($login: String!, $playerType: String!) {
            streamPlaybackAccessToken(
                channelName: $login,
                params: {
                    platform: "web",
                    playerBackend: "mediaplayer",
                    playerType: $playerType
                }
            ) {
                value
                signature
            }
        }
    "#;

    let v = gql_request(
        client,
        json!({
            "query": query,
            "variables": { "login": clean, "playerType": player_type }
        }),
    )
    .await?;

    let token_obj = v
        .pointer("/data/streamPlaybackAccessToken")
        .filter(|x| !x.is_null())
        .ok_or_else(|| format!("No playback access token for channel '{}'", clean))?;

    let value = token_obj
        .get("value")
        .and_then(|s| s.as_str())
        .ok_or("Missing token value")?
        .to_string();
    let signature = token_obj
        .get("signature")
        .and_then(|s| s.as_str())
        .ok_or("Missing token signature")?
        .to_string();

    Ok(PlaybackToken { value, signature })
}

pub async fn fetch_vod_access_token(
    client: &Client,
    vod_id: &str,
) -> Result<PlaybackToken, String> {
    let query = r#"
        query VodAccessToken($id: ID!) {
            videoPlaybackAccessToken(
                id: $id,
                params: {
                    platform: "web",
                    playerBackend: "mediaplayer",
                    playerType: "site"
                }
            ) {
                value
                signature
            }
        }
    "#;

    let v = gql_request(
        client,
        json!({ "query": query, "variables": { "id": vod_id } }),
    )
    .await?;

    let token_obj = v
        .pointer("/data/videoPlaybackAccessToken")
        .filter(|x| !x.is_null())
        .ok_or_else(|| format!("No playback access token for VOD '{}'", vod_id))?;

    let value = token_obj
        .get("value")
        .and_then(|s| s.as_str())
        .ok_or("Missing VOD token value")?
        .to_string();
    let signature = token_obj
        .get("signature")
        .and_then(|s| s.as_str())
        .ok_or("Missing VOD token signature")?
        .to_string();

    Ok(PlaybackToken { value, signature })
}

pub async fn fetch_live_master_playlist(
    client: &Client,
    channel: &str,
    player_type: &str,
    custom_proxy_url: Option<&str>,
) -> Result<String, String> {
    let clean = channel.trim().to_lowercase();

    // Optional user-configured external HLS proxy (strictly anonymous, zero auth tokens sent).
    if let Some(proxy_base) = custom_proxy_url.filter(|s| !s.trim().is_empty()) {
        let base = proxy_base.trim().trim_end_matches('/');
        let url = format!("{}/{}.m3u8", base, urlencoding::encode(&clean));
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(text) = resp.text().await {
                    if text.contains("#EXTM3U") {
                        return Ok(text);
                    }
                }
            }
        }
    }

    let token = fetch_stream_access_token(client, &clean, player_type).await?;
    let p: u32 = rand::thread_rng().gen_range(1_000_000..9_999_999);
    let url = format!(
        "{}/{}.m3u8?allow_source=true&allow_audio_only=true&fast_bread=true&p={}&sig={}&token={}",
        TWITCH_USHER_LIVE,
        urlencoding::encode(&clean),
        p,
        urlencoding::encode(&token.signature),
        urlencoding::encode(&token.value)
    );

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch Usher playlist: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Channel '{}' is offline or unavailable (HTTP {})",
            clean,
            resp.status()
        ));
    }

    resp.text()
        .await
        .map_err(|e| format!("Failed to read playlist text: {e}"))
}

pub async fn fetch_vod_master_playlist(client: &Client, vod_id: &str) -> Result<String, String> {
    let token = fetch_vod_access_token(client, vod_id).await?;
    let p: u32 = rand::thread_rng().gen_range(1_000_000..9_999_999);
    let url = format!(
        "{}/{}.m3u8?allow_source=true&allow_audio_only=true&p={}&sig={}&token={}",
        TWITCH_USHER_VOD,
        urlencoding::encode(vod_id),
        p,
        urlencoding::encode(&token.signature),
        urlencoding::encode(&token.value)
    );

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch VOD playlist: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "VOD '{}' is unavailable (HTTP {})",
            vod_id,
            resp.status()
        ));
    }

    resp.text()
        .await
        .map_err(|e| format!("Failed to read VOD playlist text: {e}"))
}

#[cfg(test)]
mod live_tests {
    use super::*;

    #[tokio::test]
    #[ignore = "hits live Twitch GQL and Usher endpoints"]
    async fn live_smoke_directory_and_hls() {
        let client = build_http_client();
        let streams = fetch_top_streams(&client, 5, None)
            .await
            .expect("fetch_top_streams failed");
        println!("Top streams returned: {}", streams.len());
        assert!(!streams.is_empty(), "expected at least one live stream");
        let first = &streams[0];
        println!(
            "First live stream: {} ({}) - {} viewers - {}",
            first.display_name, first.login, first.viewer_count, first.game_name
        );

        let cats = fetch_top_categories(&client, 5)
            .await
            .expect("fetch_top_categories failed");
        println!("Top categories returned: {}", cats.len());
        assert!(!cats.is_empty());

        let details = fetch_channel_details(&client, &first.login)
            .await
            .expect("fetch_channel_details failed");
        println!(
            "Channel details for {}: live={}, vods={}",
            details.login,
            details.is_live,
            details.vods.len()
        );

        let playlist = fetch_live_master_playlist(&client, &first.login, "embed", None)
            .await
            .expect("fetch_live_master_playlist failed");
        assert!(
            playlist.contains("#EXTM3U"),
            "expected valid HLS master playlist"
        );
        println!("Master playlist bytes: {}", playlist.len());
    }
}

