# OpenTwitch

An open-source, privacy-first Twitch client for **Windows, macOS, Linux, and Android** built with **Tauri v2 (Rust)**, **React**, **TypeScript**, and **hls.js**.

[**Download Latest Release (Windows / macOS / Linux / Android APK)**](https://github.com/matias-santurio/open-twitch/releases)

## Screenshots

### Live Playback & Chat (7TV / BTTV / FFZ Emotes + Local Ad-Shield)
![OpenTwitch Live Stream & Chat](docs/screenshots/watch.png)

### Browse Top Streams & Categories
![OpenTwitch Browse View](docs/screenshots/browse.png)

### Category-First Search
![OpenTwitch Category Search](docs/screenshots/search-category.png)

### Android / Mobile Responsive UI
<p align="center">
  <img src="docs/screenshots/mobile.png" alt="OpenTwitch Android Mobile View" width="280" />
</p>

## Why OpenTwitch?

- **100% Open Source & Auditable:** Plain Rust + TypeScript built directly in public GitHub Actions. No obfuscated V8 bytecode (`bytenode`), no opaque payloads, no GitHub StarGate locks.
- **Zero Third-Party Telemetry or Sync Servers:** Watch history, VOD resume positions, local favorites, and settings stay strictly on your device (`opentwitch-state.json` in your OS app data directory).
- **Zero Credential Exposure:** Browse live streams, watch VODs, and read live chat anonymously. Optional Twitch sign-in uses OAuth 2.0 Device Code Flow (read-only `user:read:follows`), stays strictly local, and is **never** sent to HLS playback or proxy endpoints.
- **Lightweight Rust Backend:** Much lower RAM usage and smaller binary size than Electron wrappers.

## Features

- **Local Rust Loopback HLS Proxy (`127.0.0.1`):** Handles CORS & Private Network Access cleanly, strips Twitch stitched-ad markers (`#EXT-X-DATERANGE`, `Amazon`/`stitched` segments), and supports automatic **Clean Fallback** switching via dual-token `embed` playlists or an optional user-supplied anonymous HLS proxy.
- **SSRF-Hardened Proxy:** Only allows upstream requests to Twitch/CDN hosts (or your explicitly configured proxy host).
- **Optional Twitch Login & Instant Followed Channels:** Sign in via `twitch.tv/activate` (no password entered in the app) to see live and offline followed channels immediately in the sidebar, home strip, and dedicated **Following** tab.
- **Category-First Search:** Search by game or category (e.g., `"deadlock"`, `"cs2"`, `"lol"`) to browse matching categories and dozens of live streams immediately, alongside matching channels.
- **Rich `hls.js` Player:** Low-latency live mode, quality selector, mouse-wheel volume over video, Cinema Mode, true Fullscreen (`F`) with Android immersive mode, Mute (`M`), Play/Pause (`Space`/`K`), Picture-in-Picture, and Stats for Nerds.
- **Live Chat with 7TV, BetterTTV, FrankerFaceZ & Native Twitch Emotes:** Anonymous read-only WebSocket connection to Twitch IRC with badge rendering and scroll-pause.
- **Local Favorites & VOD Resume:** Pin favorite channels locally with live status indicators and viewer counts, and resume VODs right where you left off.
- **Multistream Grid:** Watch up to 4 live channels simultaneously with switchable chat.

## Install

Grab the installer or APK for your platform from the [**Releases**](https://github.com/matias-santurio/open-twitch/releases) page:

- **Windows:** Run `OpenTwitch_*_x64-setup.exe` or `.msi`. *(Because this is an unsigned open-source build, Windows SmartScreen may show a warning — click **More info → Run anyway**.)*
- **macOS:** Open the `.dmg` (`aarch64` for Apple Silicon, `x64` for Intel) and drag **OpenTwitch** to Applications.
- **Linux:** Run the `.AppImage` (`chmod +x`) or install the `.deb` package.
- **Android:** Download and install `OpenTwitch_*_android-arm64.apk`.

## Building from Source

### Prerequisites

- Node.js 20+
- Rust stable toolchain (`rustup`)
- **Windows:** [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (Edge WebView2 is pre-installed on Windows 10/11)
- **Linux (Ubuntu/Debian):** `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev pkg-config`

### Commands

```bash
npm install
npm run tauri dev      # launch in dev mode
npm run tauri build    # build release desktop installer
```

### Tests

```bash
npm test
cd src-tauri && cargo test
```

## License

MIT
