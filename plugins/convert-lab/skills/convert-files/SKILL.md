---
name: convert-files
description: Convert, compress or inspect local files with the convert-lab MCP tools. Use when the user wants a file in another format (MOV to MP4, HEIC to JPG, PDF to Word or JPG, DOCX to PDF, video to GIF or MP3, images to one PDF, a favicon, ZIP to TAR.GZ), wants a video or image under a size limit for email, Discord or Slack, wants to strip location data from photos before sharing, or asks what a file really is.
---

# Converting files with Convert Lab

The `convert-lab` MCP server runs the Convert Lab engine in a local headless browser (ffmpeg.wasm, pdf.js, canvas encoders). Files never leave the machine. The first media conversion downloads the ffmpeg core (about 31 MB) once; later runs use the browser cache.

## Workflow

1. **Unsure what a file is, or about to share photos?** Call `inspect_files`. It reads signature bytes, not extensions: a `.jpg` that is really WebP gets caught. It also reports GPS location in photos. If a photo carries GPS and the user plans to share it, say so. Any conversion through Convert Lab strips that metadata.
2. **Not sure a route exists, or the user wants to understand it?** Call `plan_conversion`. It returns the exact ffmpeg command with each flag explained. Use those explanations when the user asks "why".
3. **Convert** with `convert_files`:
   - one step: `{ "paths": ["clip.mov"], "to": "mp4" }`
   - a size limit: `{ "paths": ["clip.mov"], "to": "mp4", "options": { "maxsize": "9.5MB", "width": 1280 } }`
   - a pipeline: `{ "paths": ["clip.mov"], "recipe": "mp4:duration=8|gif:width=480,fps=12" }`
   - several images become ONE file when the target is `pdf` or `gif` (a multi-page PDF, an animation).
4. Report the written paths and sizes from the result. Outputs land next to the first input unless `outDir` is set, and existing files are never overwritten.

## Choosing options

| Goal | Options |
|---|---|
| Email attachment (25 MB cap) | `maxsize: "24MB", width: 1280` |
| Discord free tier (10 MB) | `maxsize: "9.5MB", width: 1280` |
| Fast container change, no quality loss (MOV/MKV → MP4) | `copy: true` (fails if the codec doesn't fit the container; then drop it) |
| Trim | `start: 30, duration: 15` (seconds) |
| Web images | `to: "webp", width: 1600, quality: 80` |
| Podcast/speech audio | `to: "mp3", bitrate: "128k"` |
| PDF pages to images | `to: "jpg", dpi: 150, pages: "1-3"` |

Call `list_conversions` for every target and option, and for ready-made recipes. Each recipe has a link the user can open to run the same pipeline in their browser.

## Limits to mention when relevant

- PDF → Word/EPUB keeps text only, rebuilt from glyph positions. Scanned PDFs have no text layer (that needs OCR).
- DOCX/EPUB/Markdown → PDF renders pages as images, so text is not selectable.
- ffmpeg runs single-threaded WebAssembly: about 3–10× slower than native ffmpeg. Trim long videos to test settings first.
- Very large videos (over about 1 GB) can exceed WebAssembly memory. Use `start`/`duration` or lower `width`.
