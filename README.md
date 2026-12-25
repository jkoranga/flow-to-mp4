# flow-to-mp4

Generate videos with **Google Flow** (`flow.google.com`) using your local Chrome session (no paid video API key needed) and **automatically upload them to YouTube** with full metadata, duplicate protection, and `YouTube-Receipt.json` manifests.

Inspired by [`HTML-to-MP4`](https://github.com/jkoranga/HTML-to-MP4) (upload, metadata, duplicate protection, and MCP architecture) and [`flow-mcp`](https://github.com/GTAI-1/flow-mcp) (local Chrome automation for Google Flow).

---

## Features

- **Google Flow Browser Automation (`src/flow/`)**
  - Uses Playwright with a persistent Chrome profile (`~/.flow-to-mp4/chrome-profile`).
  - Sign in once via `npm run login` — no passwords stored or typed by the app.
  - Supports `16:9` (Landscape) and `9:16` (YouTube Shorts) aspect ratios.
  - Automatically downloads the rendered `.mp4` and computes its SHA-256 hash (`ep-<16-hex>`).
- **Automatic YouTube Upload & Metadata (`src/youtube/`)**
  - Full YouTube Data API v3 Resumable Upload (2 MiB chunked streaming).
  - Validates `title`, `description`, `tags`, `hashtags`, `mode` (`private`, `unlisted`, `public`, `scheduled`), `publishAt`, `audience` (`general` | `kids`), `categoryId`, `defaultLanguage` (auto-detects Hindi `hi` vs `en`), and `containsSyntheticMedia` (defaults to `true` for AI-generated videos).
  - Supports `short` / `long` metadata JSON bundles.
  - **Duplicate Protection & Receipts:** Blocks duplicate `episodeId`, MP4 SHA-256 hash, or normalized title (`HTTP 409`), and writes `YouTube-Receipt.json` beside every uploaded MP4.
  - **Encrypted OAuth2 Token Store:** Uses PKCE + AES-256-GCM encrypted refresh tokens (`~/.flow-to-mp4/youtube-tokens.enc.json`).
- **3 Ways to Run**
  1. **Web Control Panel** (`npm start` → `http://localhost:3737`)
  2. **CLI Pipeline** (`npm run pipeline -- --prompt "..." --title "..."`)
  3. **MCP Server** (`npm run mcp` for Claude Desktop, Claude Code, Codex, or Antigravity)

---

## Quick Start

```bash
npm install
cp .env.example .env
# Add YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, and YOUTUBE_ENCRYPTION_KEY in .env
```

### 1. Sign in to Google Flow (one time)

```bash
npm run login
```

Sign in to Google in the Chrome window that opens, open/create a Flow project, and close the window when done.

### 2. Start the Web Control Panel

```bash
npm start
```

Open `http://localhost:3737`, click **Connect YouTube Channel**, enter your Google Flow prompt + YouTube metadata, and click **Generate Video & Auto-Upload**.

### 3. Or Run via CLI

```bash
npm run pipeline -- \
  --prompt "Cinematic drone shot over misty Himalayan mountains at sunrise" \
  --aspect 9:16 \
  --title "Himalayan Sunrise #shorts" \
  --mode private
```

Or upload an existing MP4 with a metadata JSON file:

```bash
npm run upload -- --file output/video.mp4 --metadata metadata.json
```

### 4. Connect as an MCP Server

Add to your `mcp_config.json` / `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "flow-to-mp4": {
      "command": "node",
      "args": ["/absolute/path/to/flow-to-mp4/mcp/server.mjs"]
    }
  }
}
```

Exposed MCP tools:
- `check_flow_session`
- `saved_youtube_channel`
- `generate_flow_video`
- `upload_video_with_metadata`
- `generate_and_upload_flow_video`

---

## Tests

```bash
npm test
```
