These files are the unmodified ESM build of `@ffmpeg/ffmpeg` 0.12.10
(https://github.com/ffmpegwasm/ffmpeg.wasm), copied here so its Web Worker
loads from the same origin as the page.

License: MIT (as declared in the package's package.json).
Copyright (c) Jerome Wu and the ffmpeg.wasm contributors.

The ffmpeg core itself (`@ffmpeg/core`, WebAssembly) is not vendored. It is
downloaded from unpkg at runtime and is covered by its own licenses
(FFmpeg is LGPL/GPL depending on the enabled libraries).
