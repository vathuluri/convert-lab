# Convert Lab plugin

Lets Claude Code (and any MCP client) convert files on your machine with the [Convert Lab](https://vijayathuluri.netlify.app/portfolioprojects/convert-lab.html) engine. Nothing is uploaded.

## Install (Claude Code)

```
/plugin marketplace add vathuluri/convert-lab
/plugin install convert-lab@vijay-tools
```

Then ask in plain words: *"convert clip.mov to an mp4 under 10 MB"*, *"turn these HEIC photos into one PDF"*, *"is there location data in IMG_2041.jpg?"*, or use `/convert-lab:convert`.

Requirements: Node 22+ and Chrome, Edge or Chromium installed. There are no npm dependencies.

## Tools

| Tool | What it does |
|---|---|
| `convert_files` | Converts files or runs a recipe (`mp4:maxsize=10MB\|gif:width=480`). Writes outputs next to the input and never overwrites. |
| `inspect_files` | Identifies files by signature bytes. Reports extension mismatches and photo GPS/camera metadata. |
| `plan_conversion` | Dry run: the engine per step and the exact ffmpeg command, with each flag explained. |
| `list_conversions` | Formats, targets, options and ready-made recipes with share links. |
| `convert_units` / `convert_time` | Units (KB vs KiB, °F, …) and DST-aware time zones / Unix timestamps. |

## How it works

```
MCP client ──stdio JSON-RPC──► convert-lab-mcp.mjs ──DevTools Protocol──► headless Chrome/Edge
                                                                          └─ Convert Lab page: window.convertLab
```

The server speaks MCP over stdio by hand and drives your installed browser through the Chrome DevTools Protocol, using Node's built-in WebSocket. The page does the work: ffmpeg.wasm for media, pdf.js for PDFs, canvas encoders for images, and hand-written ZIP/TAR/ICO/EPUB writers. Files move in base64 chunks of a few MB. The browser profile is cached, so the 31 MB ffmpeg core downloads once.

## Other MCP clients

```json
{ "mcpServers": { "convert-lab": { "command": "node", "args": ["/path/to/plugins/convert-lab/server/convert-lab-mcp.mjs"] } } }
```

Environment variables: `CONVERT_LAB_URL` (page to drive, e.g. a local copy), `CONVERT_LAB_BROWSER` (browser executable), `CONVERT_LAB_IDLE_MS` (close the browser when idle, default 5 minutes).
