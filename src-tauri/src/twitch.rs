use crate::models::{
    CategoryCard, ChannelDetails, DeviceAuthStart, FollowedChannel, FollowedChannelsResponse,
    SearchResults, StreamCard, TwitchAuth, VodCard,
};
use rand::Rng;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const TWITCH_GQL_URL: &str = "https://gql.twitch.tv/gql";
pub const TWITCH_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";
/// Public first-party TV/Console Client-ID supporting OAuth 2.0 Device Code Flow.
/// Used strictly for optional user login (reading followed channels).
/// Never sent to Usher HLS playback or custom proxies.
pub const TWITCH_AUTH_CLIENT_ID: &str = "ue6666qo983tsx6so1t0vnawi233wa";
pub const TWITCH_AUTH_SCOPES: &str = "user:read:follows user_follows_edit";
pub const TWITCH_OAUTH_DEVICE_URL: &str = "https://id.twitch.tv/oauth2/device";
pub const TWITCH_OAUTH_TOKEN_URL: &str = "https://id.twitch.tv/oauth2/token";
pub const TWITCH_OAUTH_REVOKE_URL: &str = "https://id.twitch.tv/oauth2/revoke";
pub const TWITCH_HELIX_URL: &str = "https://api.twitch.tv/helix";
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

async fn gql_auth_request(
    client: &Client,
    access_token: &str,
    payload: Value,
) -> Result<Value, String> {
    let resp = client
        .post(TWITCH_GQL_URL)
        .header("Client-Id", TWITCH_AUTH_CLIENT_ID)
        .header("Authorization", format!("OAuth {}", access_token))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Network error contacting Twitch GQL: {e}"))?;

    if resp.status().as_u16() == 401 {
        return Err("UNAUTHORIZED".to_string());
    }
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

fn parse_category_node(n: &Value) -> Option<CategoryCard> {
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
}

fn expand_category_alias(term: &str) -> Option<&'static str> {
    match term.trim().to_lowercase().as_str() {
        "cs2" | "csgo" | "cs:go" | "cs" => Some("Counter-Strike"),
        "lol" => Some("League of Legends"),
        "dota" => Some("Dota 2"),
        "gta" | "gtav" | "gta5" | "gta v" | "gta 5" => Some("Grand Theft Auto V"),
        "wow" => Some("World of Warcraft"),
        "poe" => Some("Path of Exile"),
        "poe2" => Some("Path of Exile 2"),
        "tft" => Some("Teamfight Tactics"),
        "ow" | "ow2" => Some("Overwatch 2"),
        "rl" => Some("Rocket League"),
        "r6" | "r6s" => Some("Tom Clancy's Rainbow Six Siege"),
        "dbd" => Some("Dead by Daylight"),
        "val" => Some("VALORANT"),
        "apex" => Some("Apex Legends"),
        "mc" => Some("Minecraft"),
        "cod" | "warzone" => Some("Call of Duty: Warzone"),
        "eft" | "tarkov" => Some("Escape from Tarkov"),
        "osrs" => Some("Old School RuneScape"),
        "ff14" | "ffxiv" => Some("FINAL FANTASY XIV ONLINE"),
        _ => None,
    }
}

fn is_valid_twitch_login(s: &str) -> bool {
    let len = s.len();
    (2..=25).contains(&len)
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

pub(crate) fn rank_categories(mut cats: Vec<CategoryCard>, query: &str) -> Vec<CategoryCard> {
    let q_lower = query.trim().to_lowercase();
    let alias_lower = expand_category_alias(&q_lower).map(|s| s.to_lowercase());

    cats.sort_by(|a, b| {
        let a_live = a.viewers_count > 0;
        let b_live = b.viewers_count > 0;
        if a_live != b_live {
            return b_live.cmp(&a_live);
        }

        let a_name = a.display_name.to_lowercase();
        let b_name = b.display_name.to_lowercase();
        let a_exact = (a_name == q_lower || alias_lower.as_deref() == Some(a_name.as_str()))
            && a.viewers_count >= 25;
        let b_exact = (b_name == q_lower || alias_lower.as_deref() == Some(b_name.as_str()))
            && b.viewers_count >= 25;
        if a_exact != b_exact {
            return b_exact.cmp(&a_exact);
        }

        b.viewers_count
            .cmp(&a.viewers_count)
            .then_with(|| a_name.cmp(&b_name))
    });
    cats
}

pub async fn search_categories(
    client: &Client,
    term: &str,
    limit: u32,
) -> Result<Vec<CategoryCard>, String> {
    let clean = term.trim();
    if clean.is_empty() {
        return Ok(Vec::new());
    }

    let clamped = limit.clamp(1, 20);
    let query = r#"
        query SearchCategories($query: String!, $first: Int!) {
            searchCategories(query: $query, first: $first) {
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
        json!({ "query": query, "variables": { "query": clean, "first": clamped } }),
    )
    .await?;

    let edges = v
        .pointer("/data/searchCategories/edges")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(edges
        .iter()
        .filter_map(|edge| edge.get("node").and_then(parse_category_node))
        .collect())
}

async fn fetch_search_suggestions_raw(
    client: &Client,
    clean: &str,
) -> Result<(Vec<StreamCard>, Vec<CategoryCard>, Vec<String>), String> {
    let query = r#"
        query SearchSuggestions($query: String!) {
            searchSuggestions(queryFragment: $query) {
                edges {
                    node {
                        text
                        content {
                            __typename
                            ... on SearchSuggestionCategory {
                                id
                                boxArtURL
                                game {
                                    id
                                    name
                                    displayName
                                    viewersCount
                                    boxArtURL(width: 285, height: 380)
                                }
                            }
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

    let mut channels = Vec::new();
    let mut categories = Vec::new();
    let mut text_candidates = Vec::new();

    for edge in edges {
        let text = edge
            .pointer("/node/text")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .trim();
        let content = edge.pointer("/node/content").filter(|c| !c.is_null());

        let Some(content) = content else {
            if is_valid_twitch_login(text) {
                text_candidates.push(text.to_lowercase());
            }
            continue;
        };

        let typename = content
            .get("__typename")
            .and_then(|s| s.as_str())
            .unwrap_or("");

        if typename == "SearchSuggestionCategory" {
            if let Some(game) = content.get("game") {
                if let Some(mut cat) = parse_category_node(game) {
                    if cat.box_art_url.is_empty() {
                        if let Some(raw) = content.get("boxArtURL").and_then(|s| s.as_str()) {
                            cat.box_art_url = format_thumb(raw, 285, 380);
                        }
                    }
                    categories.push(cat);
                }
            }
            continue;
        }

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

        channels.push(StreamCard {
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

    Ok((channels, categories, text_candidates))
}

pub async fn search_twitch(client: &Client, term: &str) -> Result<SearchResults, String> {
    let clean = term.trim();
    if clean.is_empty() {
        return Ok(SearchResults::default());
    }

    let alias_target = expand_category_alias(clean);

    let (cats_res, sug_res, alias_cats_res) = tokio::join!(
        search_categories(client, clean, 12),
        fetch_search_suggestions_raw(client, clean),
        async {
            if let Some(alias) = alias_target {
                search_categories(client, alias, 5).await
            } else {
                Ok(Vec::new())
            }
        }
    );

    let mut seen_cat_ids: HashSet<String> = HashSet::new();
    let mut all_categories: Vec<CategoryCard> = Vec::new();
    let mut push_cat = |cat: CategoryCard| {
        let key = if cat.id.is_empty() {
            cat.name.to_lowercase()
        } else {
            cat.id.clone()
        };
        if seen_cat_ids.insert(key) {
            all_categories.push(cat);
        }
    };

    if let Ok(list) = alias_cats_res {
        for c in list {
            push_cat(c);
        }
    }
    if let Ok(list) = cats_res {
        for c in list {
            push_cat(c);
        }
    }

    let (mut channels, sug_cats, text_candidates) = sug_res.unwrap_or_default();
    for c in sug_cats {
        push_cat(c);
    }

    let ranked_categories = rank_categories(all_categories, clean);

    // Pick best matching live category to immediately populate live streams
    let matched_category = ranked_categories
        .iter()
        .find(|c| c.viewers_count > 0)
        .cloned();

    // Build candidate channel logins to resolve (exact login + text-only suggestions)
    let mut seen_logins: HashSet<String> = channels
        .iter()
        .map(|c| c.login.to_lowercase())
        .collect();
    let mut logins_to_lookup: Vec<String> = Vec::new();
    let clean_lower = clean.to_lowercase();
    if is_valid_twitch_login(&clean_lower) && seen_logins.insert(clean_lower.clone()) {
        logins_to_lookup.push(clean_lower.clone());
    }
    for cand in text_candidates {
        if logins_to_lookup.len() >= 10 {
            break;
        }
        if seen_logins.insert(cand.clone()) {
            logins_to_lookup.push(cand);
        }
    }

    let (category_streams_res, resolved_users_res) = tokio::join!(
        async {
            if let Some(ref cat) = matched_category {
                fetch_top_streams(client, 36, Some(cat.name.clone())).await
            } else {
                Ok(Vec::new())
            }
        },
        async {
            if logins_to_lookup.is_empty() {
                Ok(Vec::new())
            } else {
                fetch_users_live_status(client, &logins_to_lookup).await
            }
        }
    );

    if let Ok(resolved) = resolved_users_res {
        for user in resolved {
            let is_exact = user.login.eq_ignore_ascii_case(&clean_lower);
            // Keep resolved text suggestions if they are currently live or an exact username match
            if user.is_live || is_exact {
                channels.push(user);
            }
        }
    }

    // Sort channels: live first by viewer count, then exact match, then alphabetical
    channels.sort_by(|a, b| {
        b.is_live
            .cmp(&a.is_live)
            .then_with(|| {
                let a_exact = a.login.eq_ignore_ascii_case(&clean_lower);
                let b_exact = b.login.eq_ignore_ascii_case(&clean_lower);
                b_exact.cmp(&a_exact)
            })
            .then_with(|| b.viewer_count.cmp(&a.viewer_count))
            .then_with(|| a.login.cmp(&b.login))
    });

    Ok(SearchResults {
        categories: ranked_categories.into_iter().take(12).collect(),
        matched_category,
        category_streams: category_streams_res.unwrap_or_default(),
        channels,
    })
}

pub async fn search_channels(client: &Client, term: &str) -> Result<Vec<StreamCard>, String> {
    let res = search_twitch(client, term).await?;
    let mut out = res.channels;
    let mut seen: HashSet<String> = out.iter().map(|s| s.login.to_lowercase()).collect();
    for s in res.category_streams {
        if seen.insert(s.login.to_lowercase()) {
            out.push(s);
        }
    }
    Ok(out)
}

pub async fn fetch_channel_details(
    client: &Client,
    login: &str,
    auth: Option<&TwitchAuth>,
) -> Result<(ChannelDetails, Option<TwitchAuth>), String> {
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
                self {
                    follower {
                        followedAt
                    }
                }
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

    let payload = json!({ "query": query, "variables": { "login": clean_login } });
    let mut refreshed_auth: Option<TwitchAuth> = None;

    let v = if let Some(a) = auth {
        match gql_auth_request(client, &a.access_token, payload.clone()).await {
            Ok(val) => val,
            Err(ref e) if e == "UNAUTHORIZED" => {
                if let Ok(next) = refresh_auth_token(client, a).await {
                    match gql_auth_request(client, &next.access_token, payload.clone()).await {
                        Ok(val) => {
                            refreshed_auth = Some(next);
                            val
                        }
                        Err(_) => gql_request(client, payload).await?,
                    }
                } else {
                    gql_request(client, payload).await?
                }
            }
            Err(_) => gql_request(client, payload).await?,
        }
    } else {
        gql_request(client, payload).await?
    };

    let user = v
        .pointer("/data/user")
        .filter(|u| !u.is_null())
        .ok_or_else(|| format!("Channel '{}' not found", clean_login))?;

    let is_following = user
        .pointer("/self/follower")
        .map(|f| !f.is_null())
        .unwrap_or(false);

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

    Ok((
        ChannelDetails {
            id,
            login,
            display_name,
            description,
            avatar_url,
            followers_count,
            is_live: stream.is_some(),
            is_following,
            stream,
            vods,
        },
        refreshed_auth,
    ))
}

pub async fn fetch_users_live_status(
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

#[derive(Debug, Clone)]
pub enum DevicePollOutcome {
    Pending,
    SlowDown,
    Expired(String),
    Authorized(TwitchAuth),
}

pub async fn start_device_auth(client: &Client) -> Result<DeviceAuthStart, String> {
    let resp = client
        .post(TWITCH_OAUTH_DEVICE_URL)
        .form(&[
            ("client_id", TWITCH_AUTH_CLIENT_ID),
            ("scopes", TWITCH_AUTH_SCOPES),
        ])
        .send()
        .await
        .map_err(|e| format!("Network error starting Twitch login: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Twitch device login failed (HTTP {}): {}",
            status, body
        ));
    }

    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Twitch device login response: {e}"))?;

    let device_code = v
        .get("device_code")
        .and_then(|s| s.as_str())
        .ok_or("Missing device_code from Twitch")?
        .to_string();
    let user_code = v
        .get("user_code")
        .and_then(|s| s.as_str())
        .ok_or("Missing user_code from Twitch")?
        .to_string();
    let verification_uri = v
        .get("verification_uri")
        .and_then(|s| s.as_str())
        .unwrap_or("https://www.twitch.tv/activate")
        .to_string();
    let verification_uri_complete = format!(
        "{}?device-code={}",
        verification_uri.trim_end_matches('/'),
        urlencoding::encode(&user_code)
    );
    let expires_in = v.get("expires_in").and_then(|n| n.as_u64()).unwrap_or(1800);
    let interval = v
        .get("interval")
        .and_then(|n| n.as_u64())
        .unwrap_or(5)
        .max(2);

    Ok(DeviceAuthStart {
        device_code,
        user_code,
        verification_uri,
        verification_uri_complete,
        expires_in,
        interval,
    })
}

async fn fetch_authenticated_profile(
    client: &Client,
    access_token: &str,
) -> Result<(String, String, String, String), String> {
    // Primary: GQL currentUser
    let query = r#"
        query CurrentUserProfile {
            currentUser {
                id
                login
                displayName
                profileImageURL(width: 70)
            }
        }
    "#;
    if let Ok(v) = gql_auth_request(client, access_token, json!({ "query": query })).await {
        if let Some(u) = v.pointer("/data/currentUser").filter(|u| !u.is_null()) {
            let id = u.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
            let login = u
                .get("login")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let display_name = u
                .get("displayName")
                .and_then(|s| s.as_str())
                .unwrap_or(&login)
                .to_string();
            let avatar_url = u
                .get("profileImageURL")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            if !id.is_empty() && !login.is_empty() {
                return Ok((id, login, display_name, avatar_url));
            }
        }
    }

    // Fallback: Helix GET /helix/users
    let resp = client
        .get(format!("{}/users", TWITCH_HELIX_URL))
        .header("Client-Id", TWITCH_AUTH_CLIENT_ID)
        .header("Authorization", format!("Bearer {}", access_token))
        .send()
        .await
        .map_err(|e| format!("Network error fetching Twitch profile: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Failed to fetch Twitch user profile (HTTP {})",
            resp.status()
        ));
    }

    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Twitch profile JSON: {e}"))?;
    let u = v
        .pointer("/data/0")
        .ok_or("Twitch profile response was empty")?;
    let id = u.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let login = u
        .get("login")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let display_name = u
        .get("display_name")
        .and_then(|s| s.as_str())
        .unwrap_or(&login)
        .to_string();
    let avatar_url = u
        .get("profile_image_url")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();

    if id.is_empty() || login.is_empty() {
        return Err("Incomplete Twitch profile returned".to_string());
    }
    Ok((id, login, display_name, avatar_url))
}

pub async fn poll_device_auth(
    client: &Client,
    device_code: &str,
) -> Result<DevicePollOutcome, String> {
    let mut last_err = String::new();
    let mut resp_opt = None;

    // Retry once on transient transport errors (common on Android right after returning from background)
    // and disable keep-alive reuse so we never hit a half-closed socket.
    for attempt in 0..2 {
        match client
            .post(TWITCH_OAUTH_TOKEN_URL)
            .header(reqwest::header::CONNECTION, "close")
            .form(&[
                ("client_id", TWITCH_AUTH_CLIENT_ID),
                ("scopes", TWITCH_AUTH_SCOPES),
                ("device_code", device_code),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ])
            .send()
            .await
        {
            Ok(r) => {
                resp_opt = Some(r);
                break;
            }
            Err(e) => {
                last_err = format!("NETWORK_ERROR: {e}");
                if attempt == 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(450)).await;
                }
            }
        }
    }

    let resp = resp_opt.ok_or(last_err)?;

    let status = resp.status();
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("NETWORK_ERROR: Failed to parse Twitch token response: {e}"))?;

    if !status.is_success() {
        let msg = v
            .get("message")
            .or_else(|| v.get("error"))
            .and_then(|s| s.as_str())
            .unwrap_or("authorization_pending");
        return Ok(classify_device_poll_error(msg));
    }

    let access_token = v
        .get("access_token")
        .and_then(|s| s.as_str())
        .ok_or("Missing access_token in Twitch response")?
        .to_string();
    let refresh_token = v
        .get("refresh_token")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();

    let (user_id, login, display_name, avatar_url) =
        fetch_authenticated_profile(client, &access_token).await?;

    Ok(DevicePollOutcome::Authorized(TwitchAuth {
        access_token,
        refresh_token,
        user_id,
        login,
        display_name,
        avatar_url,
    }))
}

pub(crate) fn classify_device_poll_error(msg: &str) -> DevicePollOutcome {
    let lower = msg.to_lowercase();
    if lower.contains("authorization_pending") {
        DevicePollOutcome::Pending
    } else if lower.contains("slow_down") {
        DevicePollOutcome::SlowDown
    } else if lower.contains("expired")
        || lower.contains("invalid device code")
        || lower.contains("access_denied")
    {
        DevicePollOutcome::Expired(msg.to_string())
    } else {
        DevicePollOutcome::Pending
    }
}

pub async fn refresh_auth_token(
    client: &Client,
    current: &TwitchAuth,
) -> Result<TwitchAuth, String> {
    if current.refresh_token.trim().is_empty() {
        return Err("Session expired — please sign in again".to_string());
    }

    let resp = client
        .post(TWITCH_OAUTH_TOKEN_URL)
        .form(&[
            ("client_id", TWITCH_AUTH_CLIENT_ID),
            ("grant_type", "refresh_token"),
            ("refresh_token", current.refresh_token.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("Network error refreshing Twitch session: {e}"))?;

    if !resp.status().is_success() {
        return Err("Twitch session expired — please sign in again".to_string());
    }

    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse token refresh JSON: {e}"))?;

    let access_token = v
        .get("access_token")
        .and_then(|s| s.as_str())
        .ok_or("Missing access_token in refresh response")?
        .to_string();
    let refresh_token = v
        .get("refresh_token")
        .and_then(|s| s.as_str())
        .unwrap_or(&current.refresh_token)
        .to_string();

    let mut next = current.clone();
    next.access_token = access_token;
    next.refresh_token = refresh_token;
    Ok(next)
}

pub async fn revoke_auth_token(client: &Client, access_token: &str) {
    let _ = client
        .post(TWITCH_OAUTH_REVOKE_URL)
        .form(&[
            ("client_id", TWITCH_AUTH_CLIENT_ID),
            ("token", access_token),
        ])
        .send()
        .await;
}

async fn fetch_followed_via_gql(
    client: &Client,
    access_token: &str,
) -> Result<FollowedChannelsResponse, String> {
    let query = r#"
        query FollowedChannels {
            currentUser {
                id
                followedLiveUsers(first: 100) {
                    edges {
                        node {
                            id
                            login
                            displayName
                            profileImageURL(width: 70)
                            stream {
                                id
                                title
                                viewersCount
                                createdAt
                                previewImageURL(width: 640, height: 360)
                                game { displayName name }
                                freeformTags { name }
                            }
                        }
                    }
                }
                follows(first: 100) {
                    edges {
                        node {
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

    let v = gql_auth_request(client, access_token, json!({ "query": query })).await?;
    let current = v
        .pointer("/data/currentUser")
        .filter(|u| !u.is_null())
        .ok_or_else(|| "UNAUTHORIZED".to_string())?;

    let mut live: Vec<StreamCard> = Vec::new();
    let mut live_logins: HashSet<String> = HashSet::new();

    if let Some(edges) = current
        .pointer("/followedLiveUsers/edges")
        .and_then(|e| e.as_array())
    {
        for edge in edges {
            let Some(node) = edge.get("node") else {
                continue;
            };
            let Some(login) = node.get("login").and_then(|s| s.as_str()) else {
                continue;
            };
            let Some(stream) = node.get("stream").filter(|s| !s.is_null()) else {
                continue;
            };
            let broadcaster_id = node
                .get("id")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let display_name = node
                .get("displayName")
                .and_then(|s| s.as_str())
                .unwrap_or(login)
                .to_string();
            let avatar_url = node
                .get("profileImageURL")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let title = stream
                .get("title")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let viewer_count = stream
                .get("viewersCount")
                .and_then(|n| n.as_u64())
                .unwrap_or(0);
            let started_at = stream
                .get("createdAt")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let game_name = stream
                .get("game")
                .and_then(|g| g.get("displayName").or_else(|| g.get("name")))
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let raw_thumb = stream
                .get("previewImageURL")
                .and_then(|s| s.as_str())
                .unwrap_or("");
            let thumbnail_url = if raw_thumb.is_empty() {
                format!(
                    "https://static-cdn.jtvnw.net/previews-ttv/live_user_{}-640x360.jpg",
                    login.to_lowercase()
                )
            } else {
                format_thumb(raw_thumb, 640, 360)
            };
            let tags = stream
                .get("freeformTags")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                        .take(4)
                        .collect()
                })
                .unwrap_or_default();

            if live_logins.insert(login.to_lowercase()) {
                live.push(StreamCard {
                    broadcaster_id,
                    login: login.to_string(),
                    display_name,
                    title,
                    game_name,
                    viewer_count,
                    thumbnail_url,
                    avatar_url,
                    started_at,
                    is_live: true,
                    tags,
                });
            }
        }
    }

    let mut offline: Vec<FollowedChannel> = Vec::new();
    let mut offline_seen: HashSet<String> = HashSet::new();

    if let Some(edges) = current.pointer("/follows/edges").and_then(|e| e.as_array()) {
        for edge in edges {
            let Some(node) = edge.get("node") else {
                continue;
            };
            let Some(login) = node.get("login").and_then(|s| s.as_str()) else {
                continue;
            };
            let lower = login.to_lowercase();
            if live_logins.contains(&lower) || !offline_seen.insert(lower) {
                continue;
            }
            offline.push(FollowedChannel {
                broadcaster_id: node
                    .get("id")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string(),
                login: login.to_string(),
                display_name: node
                    .get("displayName")
                    .and_then(|s| s.as_str())
                    .unwrap_or(login)
                    .to_string(),
                avatar_url: node
                    .get("profileImageURL")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string(),
            });
        }
    }

    live.sort_by(|a, b| b.viewer_count.cmp(&a.viewer_count));
    offline.sort_by(|a, b| {
        a.display_name
            .to_lowercase()
            .cmp(&b.display_name.to_lowercase())
    });

    Ok(FollowedChannelsResponse { live, offline })
}

async fn fetch_followed_via_helix(
    client: &Client,
    auth: &TwitchAuth,
) -> Result<FollowedChannelsResponse, String> {
    let live_url = format!(
        "{}/streams/followed?user_id={}&first=100",
        TWITCH_HELIX_URL,
        urlencoding::encode(&auth.user_id)
    );
    let follows_url = format!(
        "{}/channels/followed?user_id={}&first=100",
        TWITCH_HELIX_URL,
        urlencoding::encode(&auth.user_id)
    );

    let (live_resp, follows_resp) = tokio::join!(
        client
            .get(&live_url)
            .header("Client-Id", TWITCH_AUTH_CLIENT_ID)
            .header("Authorization", format!("Bearer {}", auth.access_token))
            .send(),
        client
            .get(&follows_url)
            .header("Client-Id", TWITCH_AUTH_CLIENT_ID)
            .header("Authorization", format!("Bearer {}", auth.access_token))
            .send()
    );

    let live_resp = live_resp.map_err(|e| format!("Network error fetching followed streams: {e}"))?;
    if live_resp.status().as_u16() == 401 {
        return Err("UNAUTHORIZED".to_string());
    }
    if !live_resp.status().is_success() {
        return Err(format!(
            "Helix followed streams returned HTTP {}",
            live_resp.status()
        ));
    }

    let live_json: Value = live_resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Helix followed streams: {e}"))?;

    let live_rows = live_json
        .get("data")
        .and_then(|d| d.as_array())
        .cloned()
        .unwrap_or_default();

    let follows_rows = match follows_resp {
        Ok(r) if r.status().is_success() => r
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned())
            .unwrap_or_default(),
        _ => Vec::new(),
    };

    // Batch-lookup avatars for live channels via GQL users(logins)
    let live_login_list: Vec<String> = live_rows
        .iter()
        .filter_map(|r| r.get("user_login").and_then(|s| s.as_str()).map(|s| s.to_string()))
        .collect();
    let avatar_map: HashMap<String, String> = if !live_login_list.is_empty() {
        fetch_users_live_status(client, &live_login_list)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|s| (s.login.to_lowercase(), s.avatar_url))
            .collect()
    } else {
        HashMap::new()
    };

    let mut live = Vec::new();
    let mut live_logins = HashSet::new();
    for row in live_rows {
        let Some(login) = row.get("user_login").and_then(|s| s.as_str()) else {
            continue;
        };
        let lower = login.to_lowercase();
        if !live_logins.insert(lower.clone()) {
            continue;
        }
        let broadcaster_id = row
            .get("user_id")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let display_name = row
            .get("user_name")
            .and_then(|s| s.as_str())
            .unwrap_or(login)
            .to_string();
        let title = row
            .get("title")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let game_name = row
            .get("game_name")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let viewer_count = row
            .get("viewer_count")
            .and_then(|n| n.as_u64())
            .unwrap_or(0);
        let started_at = row
            .get("started_at")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let raw_thumb = row
            .get("thumbnail_url")
            .and_then(|s| s.as_str())
            .unwrap_or("");
        let thumbnail_url = if raw_thumb.is_empty() {
            format!("https://static-cdn.jtvnw.net/previews-ttv/live_user_{lower}-640x360.jpg")
        } else {
            format_thumb(raw_thumb, 640, 360)
        };
        let avatar_url = avatar_map.get(&lower).cloned().unwrap_or_default();
        let tags = row
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|s| s.as_str().map(|x| x.to_string()))
                    .take(4)
                    .collect()
            })
            .unwrap_or_default();

        live.push(StreamCard {
            broadcaster_id,
            login: login.to_string(),
            display_name,
            title,
            game_name,
            viewer_count,
            thumbnail_url,
            avatar_url,
            started_at,
            is_live: true,
            tags,
        });
    }

    let mut offline = Vec::new();
    let mut seen_off = HashSet::new();
    for row in follows_rows {
        let Some(login) = row.get("broadcaster_login").and_then(|s| s.as_str()) else {
            continue;
        };
        let lower = login.to_lowercase();
        if live_logins.contains(&lower) || !seen_off.insert(lower) {
            continue;
        }
        offline.push(FollowedChannel {
            broadcaster_id: row
                .get("broadcaster_id")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string(),
            login: login.to_string(),
            display_name: row
                .get("broadcaster_name")
                .and_then(|s| s.as_str())
                .unwrap_or(login)
                .to_string(),
            avatar_url: String::new(),
        });
    }

    live.sort_by(|a, b| b.viewer_count.cmp(&a.viewer_count));
    offline.sort_by(|a, b| {
        a.display_name
            .to_lowercase()
            .cmp(&b.display_name.to_lowercase())
    });

    Ok(FollowedChannelsResponse { live, offline })
}

/// Fetches the signed-in user's followed live & offline channels.
/// Automatically refreshes the OAuth token if expired and returns the updated `TwitchAuth`
/// so the caller can persist it.
pub async fn fetch_followed_channels(
    client: &Client,
    auth: &TwitchAuth,
) -> Result<(FollowedChannelsResponse, Option<TwitchAuth>), String> {
    match fetch_followed_via_gql(client, &auth.access_token).await {
        Ok(res) => return Ok((res, None)),
        Err(ref e) if e == "UNAUTHORIZED" => {
            if let Ok(refreshed) = refresh_auth_token(client, auth).await {
                if let Ok(res) = fetch_followed_via_gql(client, &refreshed.access_token).await {
                    return Ok((res, Some(refreshed)));
                }
                if let Ok(res) = fetch_followed_via_helix(client, &refreshed).await {
                    return Ok((res, Some(refreshed)));
                }
            }
            return Err("Twitch session expired — please sign in again".to_string());
        }
        Err(_) => {}
    }

    // GQL failed for a non-auth reason — try Helix with current token, then refreshed token
    match fetch_followed_via_helix(client, auth).await {
        Ok(res) => Ok((res, None)),
        Err(ref e) if e == "UNAUTHORIZED" => {
            let refreshed = refresh_auth_token(client, auth).await?;
            let res = fetch_followed_via_helix(client, &refreshed).await?;
            Ok((res, Some(refreshed)))
        }
        Err(e) => Err(e),
    }
}

async fn mutate_follow_once(
    client: &Client,
    access_token: &str,
    target_id: &str,
    follow: bool,
) -> Result<(), String> {
    let payload = if follow {
        json!({
            "query": r#"
                mutation FollowUser($targetID: ID!) {
                    followUser(input: { targetID: $targetID, disableNotifications: false }) {
                        follow {
                            user { id }
                        }
                        error {
                            code
                        }
                    }
                }
            "#,
            "variables": { "targetID": target_id }
        })
    } else {
        json!({
            "query": r#"
                mutation UnfollowUser($targetID: ID!) {
                    unfollowUser(input: { targetID: $targetID }) {
                        follow {
                            user { id }
                        }
                    }
                }
            "#,
            "variables": { "targetID": target_id }
        })
    };

    let v = gql_auth_request(client, access_token, payload).await?;

    if let Some(errors) = v.get("errors").and_then(|e| e.as_array()) {
        if let Some(first) = errors.first() {
            let msg = first
                .get("message")
                .and_then(|s| s.as_str())
                .unwrap_or("Twitch follow request failed");
            let code = first
                .pointer("/extensions/code")
                .and_then(|s| s.as_str())
                .unwrap_or("");
            let lower = format!("{} {}", msg, code).to_lowercase();
            if lower.contains("unauthenticated") || lower.contains("invalid oauth") {
                return Err("UNAUTHORIZED".to_string());
            }
            if lower.contains("forbidden")
                || lower.contains("unauthorized")
                || lower.contains("scope")
                || lower.contains("permission")
            {
                return Err(
                    "REAUTH_REQUIRED: Please sign out and sign in again to grant Twitch follow permissions."
                        .to_string(),
                );
            }
            return Err(format!("Twitch rejected follow update: {}", msg));
        }
    }

    if follow {
        if let Some(err_code) = v
            .pointer("/data/followUser/error/code")
            .and_then(|s| s.as_str())
        {
            return Err(format!("Could not follow channel ({})", err_code));
        }
        if v.pointer("/data/followUser/follow").map(|f| f.is_null()).unwrap_or(true) {
            return Err(
                "REAUTH_REQUIRED: Please sign out and sign in again to grant Twitch follow permissions."
                    .to_string(),
            );
        }
    } else if v.pointer("/data/unfollowUser").map(|f| f.is_null()).unwrap_or(true) {
        return Err(
            "REAUTH_REQUIRED: Please sign out and sign in again to grant Twitch follow permissions."
                .to_string(),
        );
    }

    Ok(())
}

/// Follow or unfollow a Twitch channel by broadcaster ID for the signed-in user.
/// Transparently refreshes the OAuth token if expired and returns the updated `TwitchAuth`.
pub async fn set_channel_follow(
    client: &Client,
    auth: &TwitchAuth,
    target_id: &str,
    follow: bool,
) -> Result<Option<TwitchAuth>, String> {
    let clean_id = target_id.trim();
    if clean_id.is_empty() {
        return Err("Missing broadcaster ID".to_string());
    }

    match mutate_follow_once(client, &auth.access_token, clean_id, follow).await {
        Ok(()) => Ok(None),
        Err(ref e) if e == "UNAUTHORIZED" => {
            let refreshed = refresh_auth_token(client, auth).await?;
            mutate_follow_once(client, &refreshed.access_token, clean_id, follow).await?;
            Ok(Some(refreshed))
        }
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod unit_tests {
    use super::*;

    fn cat(id: &str, name: &str, viewers: u64) -> CategoryCard {
        CategoryCard {
            id: id.to_string(),
            name: name.to_string(),
            display_name: name.to_string(),
            viewers_count: viewers,
            box_art_url: String::new(),
        }
    }

    #[test]
    fn ranks_deadlock_exact_and_live_first() {
        let input = vec![
            cat("1", "DEADLOCK (2016)", 0),
            cat("2", "Deadlock Station", 0),
            cat("3", "Deadlock", 10_800),
            cat("4", "Deadlock: Online", 12),
        ];
        let ranked = rank_categories(input, "deadlock");
        assert_eq!(ranked[0].name, "Deadlock");
        assert_eq!(ranked[1].name, "Deadlock: Online");
    }

    #[test]
    fn ranks_popular_game_over_zero_or_tiny_exact_match() {
        let input = vec![
            cat("1", "LOL", 1),
            cat("2", "League of Legends", 67_000),
            cat("3", "Lollipop Chainsaw", 20),
        ];
        let ranked = rank_categories(input, "lol");
        assert_eq!(ranked[0].name, "League of Legends");
    }

    #[test]
    fn expands_common_game_aliases() {
        assert_eq!(expand_category_alias("cs2"), Some("Counter-Strike"));
        assert_eq!(expand_category_alias("LOL"), Some("League of Legends"));
        assert_eq!(expand_category_alias("poe2"), Some("Path of Exile 2"));
        assert_eq!(expand_category_alias("deadlock"), None);
    }

    #[test]
    fn classifies_device_poll_errors() {
        assert!(matches!(
            classify_device_poll_error("authorization_pending"),
            DevicePollOutcome::Pending
        ));
        assert!(matches!(
            classify_device_poll_error("slow_down"),
            DevicePollOutcome::SlowDown
        ));
        assert!(matches!(
            classify_device_poll_error("expired_token"),
            DevicePollOutcome::Expired(_)
        ));
        assert!(matches!(
            classify_device_poll_error("invalid device code"),
            DevicePollOutcome::Expired(_)
        ));
    }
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

        let (details, _) = fetch_channel_details(&client, &first.login, None)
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

    #[tokio::test]
    #[ignore = "hits live Twitch GQL search and OAuth device endpoints"]
    async fn live_smoke_category_search_and_device_auth() {
        let client = build_http_client();

        let deadlock = search_twitch(&client, "deadlock")
            .await
            .expect("search_twitch(deadlock) failed");
        println!(
            "deadlock -> categories={}, matched={:?}, category_streams={}, channels={}",
            deadlock.categories.len(),
            deadlock.matched_category.as_ref().map(|c| (&c.display_name, c.viewers_count)),
            deadlock.category_streams.len(),
            deadlock.channels.len()
        );
        assert!(
            deadlock
                .matched_category
                .as_ref()
                .map(|c| c.display_name.eq_ignore_ascii_case("deadlock"))
                .unwrap_or(false),
            "expected matched_category to be Deadlock"
        );
        assert!(
            deadlock.category_streams.len() >= 15,
            "expected lots of live Deadlock streams, got {}",
            deadlock.category_streams.len()
        );

        let cs2 = search_twitch(&client, "cs2")
            .await
            .expect("search_twitch(cs2) failed");
        println!(
            "cs2 -> matched={:?}, category_streams={}",
            cs2.matched_category.as_ref().map(|c| (&c.display_name, c.viewers_count)),
            cs2.category_streams.len()
        );
        assert!(
            cs2.matched_category
                .as_ref()
                .map(|c| c.display_name.contains("Counter-Strike"))
                .unwrap_or(false)
        );
        assert!(cs2.category_streams.len() >= 10);

        let shroud = search_twitch(&client, "shroud")
            .await
            .expect("search_twitch(shroud) failed");
        println!(
            "shroud -> channels={:?}",
            shroud.channels.iter().map(|c| &c.login).collect::<Vec<_>>()
        );
        assert!(shroud.channels.iter().any(|c| c.login.eq_ignore_ascii_case("shroud")));

        let started = start_device_auth(&client)
            .await
            .expect("start_device_auth failed");
        println!(
            "device auth -> user_code={}, uri={}",
            started.user_code, started.verification_uri_complete
        );
        assert!(!started.device_code.is_empty());
        assert!(!started.user_code.is_empty());

        let poll = poll_device_auth(&client, &started.device_code)
            .await
            .expect("poll_device_auth failed");
        assert!(matches!(poll, DevicePollOutcome::Pending));
    }
}

