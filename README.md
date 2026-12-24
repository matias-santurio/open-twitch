# OpenTwitch

An open-source, privacy-first Twitch desktop client built with **Tauri v2 (Rust)**, **React**, **TypeScript**, and **hls.js**.

[**Download Latest Release (Windows / macOS / Linux)**](https://github.com/matias-santurio/open-twitch/releases)

## Why OpenTwitch?

- **100% Open Source & Auditable:** Plain Rust + TypeScript built directly in public GitHub Actions. No obfuscated V8 bytecode (`bytenode`), no opaque payloads, no GitHub StarGate locks.
- **Zero Third-Party Telemetry or Sync Servers:** Watch history, VOD resume positions, local favorites, and settings stay strictly on your machine (`opentwitch-state.json` in your OS app data directory).
- **Zero Credential Exposure:** Browse live streams, watch VODs, and read live chat anonymously — your Twitch cookies/tokens are never transmitted to any third-party backend.
- **Lightweight Rust Backend:** Much lower RAM usage and smaller binary size than Electron wrappers.

## Features

- **Local Rust Loopback HLS Proxy (`127.0.0.1`):** Handles CORS cleanly, strips Twitch stitched-ad markers (`#EXT-X-DATERANGE`, `Amazon`/`stitched` segments), and supports automatic **Clean Fallback** switching via dual-token `embed` playlists or an optional user-supplied anonymous HLS proxy.
- **SSRF-Hardened Proxy:** Only allows upstream requests to Twitch/CDN hosts (or your explicitly configured proxy host).
- **Rich `hls.js` Player:** Low-latency live mode, quality selector, mouse-wheel volume over video, Cinema Mode, Fullscreen (`F`), Mute (`M`), Play/Pause (`Space`/`K`), Picture-in-Picture, and Stats for Nerds.
- **Live Chat with 7TV, BetterTTV, FrankerFaceZ & Native Twitch Emotes:** Anonymous read-only WebSocket connection to Twitch IRC with badge rendering and scroll-pause.
- **Local Favorites & VOD Resume:** Pin favorite channels locally with live status indicators and viewer counts, and resume VODs right where you left off.
- **Multistream Grid:** Watch up to 4 live channels simultaneously with switchable chat.

## Install

Grab the installer for your OS from the [**Releases**](https://github.com/matias-santurio/open-twitch/releases) page:

- **Windows:** Run `OpenTwitch_*_x64-setup.exe` or `.msi`. *(Because this is an unsigned open-source build, Windows SmartScreen may show a warning — click **More info → Run anyway**.)*
- **macOS:** Open the `.dmg` (`aarch64` for Apple Silicon, `x64` for Intel) and drag **OpenTwitch** to Applications.
- **Linux:** Run the `.AppImage` (`chmod +x`) or install the `.deb` package.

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
