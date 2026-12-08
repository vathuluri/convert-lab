---
description: Convert local files with Convert Lab (no uploads). Example /convert-lab:convert clip.mov to mp4 under 10MB
argument-hint: <files> to <format> [under <size>] [or a recipe like mp4:maxsize=10MB|gif]
---

Convert these files with the convert-lab MCP tools: $ARGUMENTS

1. Resolve the file paths (globs are fine; expand them yourself). If any path is missing, say which one and stop.
2. If the request includes a size ("under 10MB", "for email", "for Discord"), set `options.maxsize` (email → 24MB, Discord → 9.5MB). If it names a chain of steps, use `recipe`.
3. If the inputs include photos that may be shared, run `inspect_files` first and mention any GPS location it finds. The conversion strips it.
4. Run `convert_files`. Report each written path with its size and the size change. If a step failed, show the error and the most likely fix.
