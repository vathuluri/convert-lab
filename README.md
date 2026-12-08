# Convert Lab

A file converter that runs entirely on your machine and shows you how each conversion works. Video, audio, images (HEIC too), PDF, Word, EPUB, GIF and archives. Nothing is uploaded.

**Try it:** https://vijayathuluri.netlify.app/portfolioprojects/convert-lab.html

This repo has two parts:

- `web/` is the app: one HTML file plus two small vendored folders.
- `plugins/convert-lab/` is a Claude Code plugin and MCP server that drives the same page to convert files on disk.

## Use it from Claude Code

```
/plugin marketplace add vathuluri/convert-lab
/plugin install convert-lab@vijay-tools
```

Then ask in plain words: "convert clip.mov to an mp4 under 10 MB", "turn these HEIC photos into one PDF", "lay these photos out four per A4 page for printing". It needs Node 22+ and Chrome, Edge or Chromium. There are no npm dependencies. See [plugins/convert-lab/README.md](plugins/convert-lab/README.md).

## What is in the app

- Converters for media (ffmpeg.wasm), images (canvas encoders, libheif), PDF (pdf.js), DOCX, EPUB and ZIP/TAR.
- **PDF Editor**: replace or add text, cover, highlight, sign, add pictures, fill form fields, and reorder, rotate, delete or append pages. pdf.js draws the pages and pdf-lib writes the changes.
- **Combine Photos for Print**: up to 12 photos on one A4 or Letter page, saved as a PDF, JPG or PNG, with a live preview that shows the DPI each photo prints at.
- Recipes: chained steps you can share as a link, such as `mp4:maxsize=10MB|gif:width=480`.
- A Pipeline tab that explains each step, including every ffmpeg flag.
- An agent API (`window.convertLab`) and WebMCP tools. See [web/convert-lab.llms.md](web/convert-lab.llms.md).

## Run the app locally

```
python -m http.server 8000 --directory web
```

Large libraries (ffmpeg core, pdf.js, jsPDF) load from public CDNs the first time a tool needs them.

## License

MIT. `web/vendor/astryx` and `web/vendor/ffmpeg` keep their own licenses.
