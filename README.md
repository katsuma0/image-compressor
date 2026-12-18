# Image compressor

Paste, drop or pick an image, set a target size ("under 1 MB"), and get back the same format under that size. Runs entirely in the browser; nothing is uploaded.

- JPEG, WebP, AVIF: finds the highest quality that fits, and shrinks the dimensions only if it has to.
- PNG: lossless, so it finds the largest dimensions that fit.
- Formats the browser can't save (GIF, HEIC, BMP) come out as JPEG.

## Publish on GitHub Pages

Settings → Pages → Source: "Deploy from a branch", branch `main`, folder `/ (root)`. The site appears at `https://katsuma0.github.io/image-compressor/`.

Plain static files (`index.html`, `app.js`, `katsuma-theme.css`), no build step. Design rules are in `CLAUDE.md`.
